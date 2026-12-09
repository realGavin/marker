/**
 * Golfer tee photos (architecture §4.3): camera → private Storage bucket
 * `course-photos` at `{uid}/{uuid}.jpg` → RPC `submit_course_photo`. Every
 * submission starts as `pending` (forced server-side) and only appears after
 * review; approval earns reward points.
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import * as ImagePicker from "expo-image-picker";
import * as Location from "expo-location";
import { sb } from "./data";
import { useAuth } from "../providers/auth";

export const PHOTO_BUCKET = "course-photos";

export interface CapturedPhoto {
  uri: string;
  base64: string;
  width: number;
  height: number;
}

/** Thrown codes callers can branch on. */
export type PhotoError = "camera_denied" | "no_image" | "upload_failed" | "submit_failed" | "not_signed_in";

/** Opens the camera (never the library: a tee photo should be taken on the tee). Null if the golfer cancels. */
export async function captureTeePhoto(): Promise<CapturedPhoto | null> {
  const perm = await ImagePicker.requestCameraPermissionsAsync();
  if (!perm.granted) throw new Error("camera_denied" satisfies PhotoError);
  const result = await ImagePicker.launchCameraAsync({
    mediaTypes: ["images"],
    quality: 0.7,
    base64: true,
    exif: false,
    allowsEditing: false,
  });
  if (result.canceled) return null;
  const asset = result.assets[0];
  if (!asset?.base64) throw new Error("no_image" satisfies PhotoError);
  return { uri: asset.uri, base64: asset.base64, width: asset.width, height: asset.height };
}

/**
 * Compass heading in degrees (true north when available), or null. Only
 * tried when location permission is already granted — we don't prompt just
 * for this — and capped at 2.5 s so a slow compass never blocks a submit.
 */
export async function readHeading(): Promise<number | null> {
  try {
    const perm = await Location.getForegroundPermissionsAsync();
    if (!perm.granted) return null;
    const heading = await Promise.race([
      Location.getHeadingAsync(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 2500)),
    ]);
    if (!heading) return null;
    const deg = heading.trueHeading >= 0 ? heading.trueHeading : heading.magHeading;
    return Number.isFinite(deg) && deg >= 0 ? Math.round(deg * 10) / 10 : null;
  } catch {
    return null;
  }
}

/** RFC 4122 v4-shaped id for the object name. Not security-sensitive (the folder is the auth boundary). */
function uuidV4(): string {
  const hex = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16));
  hex[12] = "4";
  hex[16] = ((parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16);
  const h = hex.join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64_LOOKUP = (() => {
  const t = new Uint8Array(256);
  for (let i = 0; i < B64.length; i++) t[B64.charCodeAt(i)] = i;
  return t;
})();

/** base64 → ArrayBuffer without relying on atob/Buffer being present in the JS runtime. */
function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const clean = b64.replace(/[^A-Za-z0-9+/]/g, "");
  const len = Math.floor((clean.length * 3) / 4);
  const bytes = new Uint8Array(len);
  let p = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const a = B64_LOOKUP[clean.charCodeAt(i)]!;
    const b = B64_LOOKUP[clean.charCodeAt(i + 1)]!;
    const c = B64_LOOKUP[clean.charCodeAt(i + 2)] ?? 0;
    const d = B64_LOOKUP[clean.charCodeAt(i + 3)] ?? 0;
    const n = (a << 18) | (b << 12) | (c << 6) | d;
    if (p < len) bytes[p++] = (n >> 16) & 0xff;
    if (p < len && i + 2 < clean.length) bytes[p++] = (n >> 8) & 0xff;
    if (p < len && i + 3 < clean.length) bytes[p++] = n & 0xff;
  }
  return bytes.buffer.slice(0, p);
}

export interface SubmitPhotoInput {
  placeId: string;
  /** null = a general course photo (kind 'general'); set = a tee view for that hole. */
  holeId: string | null;
  photo: CapturedPhoto;
  headingDeg: number | null;
}

/** Uploads then submits; returns the new course_photos id. */
export function useSubmitCoursePhoto() {
  const { session } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: SubmitPhotoInput): Promise<string> => {
      if (!session) throw new Error("not_signed_in" satisfies PhotoError);
      const path = `${session.user.id}/${uuidV4()}.jpg`;
      const { error: upErr } = await sb()
        .storage.from(PHOTO_BUCKET)
        .upload(path, base64ToArrayBuffer(input.photo.base64), { contentType: "image/jpeg", upsert: false });
      if (upErr) throw new Error("upload_failed" satisfies PhotoError);
      const { data, error } = await sb().rpc("submit_course_photo", {
        place: input.placeId,
        hole: input.holeId,
        kind: input.holeId ? "tee_view" : "general",
        heading_deg: input.headingDeg,
        storage_path: path,
      });
      if (error) {
        // Best-effort cleanup so a failed submit doesn't strand an orphan object.
        sb().storage.from(PHOTO_BUCKET).remove([path]).then(
          () => {},
          () => {},
        );
        throw new Error(error.message || ("submit_failed" satisfies PhotoError));
      }
      return String(data);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["my-rewards"] }),
  });
}

/** Human message for a thrown photo error. */
export function photoErrorMessage(code: string): string {
  if (code === "camera_denied") return "Camera access is off. Turn it on in Settings to add a tee photo.";
  if (code === "upload_failed") return "The photo didn't upload. Check your signal and try again.";
  if (code === "not_signed_in") return "Sign in to add a photo.";
  if (/rate|limit|too_many/i.test(code)) return "That's the daily photo limit — thanks! Try again tomorrow.";
  return "Couldn't send the photo. Please try again.";
}

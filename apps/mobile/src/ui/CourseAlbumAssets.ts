import type { PhotoCredit } from "./PhotoCredits";
import { editorialArtwork } from "./EditorialArtwork";

export type CoursePhoto = {
  key: string;
  source: number | { uri: string };
  label: string;
  credit?: PhotoCredit;
  note?: "AI-rendered" | "Historical postcard";
};

type SuppliedCourseAlbum = {
  reference?: CoursePhoto;
  illustration: CoursePhoto;
};

export const suppliedCourseAlbums: Readonly<Partial<Record<string, SuppliedCourseAlbum>>> = {
  "pebble-beach-golf-course-ca": {
    reference: {
      key: "pebble-6",
      source: require("../../assets/course-albums/pebble-reference.webp"),
      label: "6th hole from across the bay",
      credit: {
        title: "Pebble Beach 6th hole",
        author: "Bernard Gagnon",
        page: "https://commons.wikimedia.org/wiki/File:Pebble_Beach_6th_hole.jpg",
        license: "CC BY-SA 3.0",
        licenseUrl: "https://creativecommons.org/licenses/by-sa/3.0/",
      },
    },
    illustration: {
      key: "pebble-illustration",
      source: require("../../assets/course-albums/pebble-illustration.jpg"),
      label: "Pebble Beach coastline",
      note: "AI-rendered",
    },
  },
  "bandon-dunes-golf-resort-or": {
    illustration: {
      key: "bandon-illustration",
      source: editorialArtwork.bandon,
      label: "Bandon Dunes and the Pacific coast",
      note: "AI-rendered",
    },
  },
  "pinehurst-no-2-nc": {
    reference: {
      key: "pinehurst-4-archive",
      source: require("../../assets/course-albums/pinehurst-reference.webp"),
      label: "4th hole at Pinehurst No. 2",
      note: "Historical postcard",
      credit: {
        title: "Pinehurst No. 2, 4th hole postcard",
        author: "State Archives of North Carolina · Massengill Postcard Collection",
        page: "https://commons.wikimedia.org/wiki/File:4th,_Pinehurst_No_2_001_(22130096452).jpg",
        license: "No known copyright restrictions",
      },
    },
    illustration: {
      key: "pinehurst-illustration",
      source: require("../../assets/course-albums/pinehurst-illustration.jpg"),
      label: "Pinehurst No. 2 sandhills",
      note: "AI-rendered",
    },
  },
  "whistling-straits-wi": {
    reference: {
      key: "whistling-lakefront",
      source: require("../../assets/course-albums/whistling-reference.webp"),
      label: "Whistling Straits on Lake Michigan",
      credit: {
        title: "Whistling Straits golf course",
        author: "Specialkboyle",
        page: "https://commons.wikimedia.org/wiki/File:Whistling_Straits_golf_course,_far_shot.jpg",
        license: "Public domain",
      },
    },
    illustration: {
      key: "whistling-illustration",
      source: require("../../assets/course-albums/whistling-illustration.jpg"),
      label: "The Straits course and Lake Michigan",
      note: "AI-rendered",
    },
  },
  "chambers-bay-golf-course-wa": {
    reference: {
      key: "chambers-bay-south",
      source: require("../../assets/course-albums/chambers-reference.webp"),
      label: "Chambers Bay from the south",
      credit: {
        title: "Chambers Bay Golf Course",
        author: "Atomic Taco",
        page: "https://commons.wikimedia.org/wiki/File:Chambers_Bay_Golf_Course_(17998597488).jpg",
        license: "CC BY-SA 2.0",
        licenseUrl: "https://creativecommons.org/licenses/by-sa/2.0/",
      },
    },
    illustration: {
      key: "chambers-illustration",
      source: require("../../assets/course-albums/chambers-illustration.jpg"),
      label: "Chambers Bay and Puget Sound",
      note: "AI-rendered",
    },
  },
};

export const editorialArtwork = {
  monterey: require("../../assets/editorial/monterey-coast.jpg"),
  sonoran: require("../../assets/editorial/sonoran-desert.jpg"),
  coastal: require("../../assets/editorial/coastal-golf.jpg"),
  memories: require("../../assets/editorial/golf-memories.jpg"),
  passport: require("../../assets/editorial/golf-passport.jpg"),
  bandon: require("../../assets/course-albums/bandon-illustration.jpg"),
};

export function isBandonTrip(stops: readonly { slug: string; city: string | null; region: string | null }[]) {
  return stops.some((stop) => stop.slug === "bandon-dunes-golf-resort-or") &&
    stops.every((stop) => stop.region === "OR" && stop.city === "Bandon");
}

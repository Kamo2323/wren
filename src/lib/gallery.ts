// The shared-parts gallery: a hidden page that shows every C2 part in every state. Browser mock mode
// only (`?gallery` or `?gallery=<section>`), so `npm run shots` can capture it; never inside Tauri.

export const GALLERY_SECTIONS = [
  { id: "home", label: "Home parts" },
  { id: "charts", label: "Charts" },
  { id: "tiles", label: "Tiles and headers" },
  { id: "controls", label: "Buttons and controls" },
  { id: "inputs", label: "Inputs" },
  { id: "lists", label: "Lists, empty states, toasts" },
] as const;

export type GallerySection = (typeof GALLERY_SECTIONS)[number]["id"];

/** Which gallery page the address asks for, or null for the app. Always null inside Tauri. */
export function galleryPage(inTauri: boolean, search: string): GallerySection | "all" | null {
  if (inTauri) return null;
  const params = new URLSearchParams(search);
  if (!params.has("gallery")) return null;
  const id = params.get("gallery");
  return GALLERY_SECTIONS.find((s) => s.id === id)?.id ?? "all";
}

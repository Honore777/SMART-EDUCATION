// Helper to build encoded public image paths.
// Handles spaces and non-ASCII filenames so they can be used with next/image.
export function publicImage(name: string): string {
  return `/images/${encodeURIComponent(name)}`;
}

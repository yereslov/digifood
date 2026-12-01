import type { MetadataRoute } from "next";

export const dynamic = "force-static";

const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: `${basePath}/`,
    name: "formdaily — your food journal",
    short_name: "formdaily",
    description: "A quieter way to keep track of food, movement, and the little things that add up.",
    start_url: `${basePath}/`,
    scope: `${basePath}/`,
    display: "standalone",
    background_color: "#121214",
    theme_color: "#121214",
    icons: [
      { src: `${basePath}/icon.svg`, sizes: "any", type: "image/svg+xml", purpose: "any" },
      { src: `${basePath}/favicon.ico`, sizes: "16x16 32x32 48x48", type: "image/x-icon", purpose: "any" },
    ],
  };
}

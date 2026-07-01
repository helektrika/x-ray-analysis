import fs from "fs";
import path from "path";
import { NextResponse } from "next/server";

// Always read the directory fresh -- this list changes whenever someone
// drops a new image in public/examples/, including while the dev server
// (or the dev Docker container, which bind-mounts this folder) is running.
export const dynamic = "force-dynamic";

const EXAMPLES_DIR = path.join(process.cwd(), "public", "examples");
const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp"]);

function labelFromFilename(filename: string): string {
  const base = filename.replace(/\.[^/.]+$/, "");
  return base.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export async function GET() {
  let files: string[] = [];
  try {
    files = fs.readdirSync(EXAMPLES_DIR);
  } catch {
    files = [];
  }

  const examples = files
    .filter((f) => IMAGE_EXTENSIONS.has(path.extname(f).toLowerCase()))
    .sort()
    .map((f) => ({
      name: labelFromFilename(f),
      url: `/examples/${encodeURIComponent(f)}`,
    }));

  return NextResponse.json({ examples });
}

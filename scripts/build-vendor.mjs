import { build } from "esbuild";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { copyFile, mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const entry = path.join(root, "scripts", "runtime-entry.mjs");
const outfile = path.join(root, "public", "vendor", "cad-viewer-runtime.min.js");
const stepWorkerEntry = path.join(root, "scripts", "step-worker-entry.mjs");
const stepWorkerOutfile = path.join(root, "public", "vendor", "step-file-format.worker.min.js");
const stepFileFormatRoot = process.env.STEP_FILE_FORMAT_ROOT
  ? path.resolve(process.env.STEP_FILE_FORMAT_ROOT)
  : path.join(root, "..", "step-file-format");
const versionFile = path.join(root, "src", "runtime-version.ts");
const bzipSource = path.join(root, "..", "inventor-file-format", "node_modules", "@digitaldefiance", "bzip2-wasm", "bzip2-1.0.8");
const bzipTarget = path.join(root, "public", "vendor", "bzip2-wasm", "bzip2-1.0.8");
const openCascadePackage = process.env.OPENCASCADE_ROOT;
const openCascadeTarget = path.join(root, "public", "vendor", "opencascade");
const rhinoPackage = path.join(root, "node_modules", "rhino3dm");
const rhinoTarget = path.join(root, "public", "vendor", "rhino3dm");
const webIfcPackage = path.join(root, "node_modules", "web-ifc");
const webIfcTarget = path.join(root, "public", "vendor", "web-ifc");
const fflatePackage = path.join(root, "node_modules", "fflate");
const fflateTarget = path.join(root, "public", "vendor", "fflate");
const sevenZipPackage = path.join(root, "node_modules", "7z-wasm");
const sevenZipTarget = path.join(root, "public", "vendor", "7z-wasm");
const solidWorksLicense = path.join(root, "..", "solidworks-file-format", "LICENSE");
const solidWorksNotices = path.join(root, "..", "solidworks-file-format", "THIRD_PARTY_NOTICES.md");
const catiaLicense = path.join(root, "..", "catia-file-format", "LICENSE");
const catiaNotices = path.join(root, "..", "catia-file-format", "THIRD_PARTY_NOTICES.md");
const fusionLicense = path.join(root, "..", "fusion-file-format", "LICENSE");
const fusionNotices = path.join(root, "..", "fusion-file-format", "THIRD_PARTY_NOTICES.md");
const creoLicense = path.join(root, "..", "creo-file-format", "LICENSE");
const creoNotices = path.join(root, "..", "creo-file-format", "THIRD_PARTY_NOTICES.md");
const solidEdgeLicense = path.join(root, "..", "solidedge-file-format", "LICENSE");
const stepFileFormatLicense = path.join(stepFileFormatRoot, "LICENSE");
const nxLicense = path.join(root, "..", "simaticnx-file-format", "LICENSE");
const nxNotices = path.join(root, "..", "simaticnx-file-format", "THIRD_PARTY_NOTICES.md");
const licenseTarget = path.join(root, "public", "vendor", "licenses");

await mkdir(path.dirname(outfile), { recursive: true });
await build({
  entryPoints: [entry],
  outfile,
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  minify: true,
  sourcemap: false,
  legalComments: "eof",
  external: ["node:module", "node:fs/promises", "opencascade.js", "opencascade.js/*"],
  loader: { ".wasm": "dataurl" },
  plugins: [{
    name: "shared-format-dependencies",
    setup(build) {
      // Resolve Inventor's dynamic import next to its separately served WASM.
      build.onResolve({ filter: /^@digitaldefiance\/bzip2-wasm\/bzip2-1\.0\.8\/bzip2\.mjs$/ }, () => ({
        path: "./bzip2-wasm/bzip2-1.0.8/bzip2.mjs", external: true,
      }));
      build.onResolve({ filter: /^(?:three(?:\/.*)?|@node-projects\/acad-ts)$/ }, (args) => ({
        path: fileURLToPath(import.meta.resolve(args.path)),
      }));
    },
  }],
});

// STEP parsing and tessellation run in a dedicated worker so large files do
// not block interaction. Bundle the unpublished sibling library into a small,
// committed browser asset; production builds never depend on that repository.
await build({
  entryPoints: [stepWorkerEntry],
  outfile: stepWorkerOutfile,
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  minify: true,
  sourcemap: false,
  legalComments: "eof",
  plugins: [{
    name: "step-file-format-root",
    setup(build) {
      build.onResolve({ filter: /^\.\.\/\.\.\/step-file-format\/dist\/(?:index|worker)\.js$/ }, (args) => ({
        path: path.join(stepFileFormatRoot, "dist", path.basename(args.path)),
      }));
    },
  }],
});

await mkdir(bzipTarget, { recursive: true });
await build({
  entryPoints: [path.join(bzipSource, "bzip2.mjs")],
  outfile: path.join(bzipTarget, "bzip2.mjs"),
  bundle: false,
  format: "esm",
  platform: "browser",
  target: "es2022",
  minify: true,
  sourcemap: false,
  legalComments: "eof",
});
await copyFile(path.join(bzipSource, "bzip2.wasm"), path.join(bzipTarget, "bzip2.wasm"));

// Keep the LGPL CAD kernel used by IGES, BREP and FreeCAD as a separately
// loaded, replaceable module instead of embedding its roughly 50 MiB WASM
// binary in the main viewer runtime.
let openCascadeVersion;
if (openCascadePackage) {
  openCascadeVersion = JSON.parse(await readFile(path.join(openCascadePackage, "package.json"), "utf8")).version;
  await mkdir(openCascadeTarget, { recursive: true });
  for (const file of ["opencascade.full.js", "opencascade.full.wasm", "LICENSE"]) {
    await copyFile(path.join(openCascadePackage, file === "LICENSE" ? "" : "dist", file), path.join(openCascadeTarget, file));
  }
} else {
  // Inventor no longer installs this optional kernel. Verify the committed pair.
  const previous = JSON.parse(await readFile(path.join(root, "public/vendor/manifest.json"), "utf8"));
  openCascadeVersion = previous.packages["opencascade.js"];
  for (const file of ["opencascade.full.js", "opencascade.full.wasm"]) {
    const hash = createHash("sha256").update(await readFile(path.join(openCascadeTarget, file))).digest("hex");
    if (hash !== previous.assets["opencascade/" + file]) throw new Error("OpenCascade checksum mismatch. Set OPENCASCADE_ROOT to refresh the kernel.");
  }
}

// The Three.js 3DM loader fetches these only after a Rhino file is selected.
await mkdir(rhinoTarget, { recursive: true });
await copyFile(path.join(rhinoPackage, "rhino3dm.js"), path.join(rhinoTarget, "rhino3dm.js"));
await copyFile(path.join(rhinoPackage, "rhino3dm.wasm"), path.join(rhinoTarget, "rhino3dm.wasm"));
// The npm tarball omits the repository license, so its exact versioned MIT
// text is committed at public/vendor/rhino3dm/LICENSE.

// web-ifc itself is emitted as a Vite lazy chunk. Its single-threaded WASM
// kernel remains a separately loaded, replaceable file next to its license.
await mkdir(webIfcTarget, { recursive: true });
await copyFile(path.join(webIfcPackage, "web-ifc.wasm"), path.join(webIfcTarget, "web-ifc.wasm"));
await copyFile(path.join(webIfcPackage, "LICENSE.md"), path.join(webIfcTarget, "LICENSE.md"));

await mkdir(fflateTarget, { recursive: true });
await copyFile(path.join(fflatePackage, "LICENSE"), path.join(fflateTarget, "LICENSE"));

// EPLAN P8 .zw1 archives load this decoder only when selected. Keeping the
// WASM beside its licenses also avoids adding 1.6 MiB to the initial app load.
await mkdir(sevenZipTarget, { recursive: true });
await copyFile(path.join(sevenZipPackage, "7zz.es6.js"), path.join(sevenZipTarget, "7zz.es6.js"));
await copyFile(path.join(sevenZipPackage, "7zz.wasm"), path.join(sevenZipTarget, "7zz.wasm"));
await copyFile(path.join(sevenZipPackage, "License.txt"), path.join(sevenZipTarget, "License.txt"));
await copyFile(path.join(sevenZipPackage, "unRarLicense.txt"), path.join(sevenZipTarget, "unRarLicense.txt"));

await mkdir(licenseTarget, { recursive: true });
await copyFile(solidWorksLicense, path.join(licenseTarget, "solidworks-file-format-LICENSE"));
await copyFile(solidWorksNotices, path.join(licenseTarget, "solidworks-file-format-NOTICES.md"));
await copyFile(catiaLicense, path.join(licenseTarget, "catia-file-format-LICENSE"));
await copyFile(catiaNotices, path.join(licenseTarget, "catia-file-format-NOTICES.md"));
await copyFile(fusionLicense, path.join(licenseTarget, "fusion-file-format-LICENSE"));
await copyFile(fusionNotices, path.join(licenseTarget, "fusion-file-format-NOTICES.md"));
await copyFile(creoLicense, path.join(licenseTarget, "creo-file-format-LICENSE"));
await copyFile(creoNotices, path.join(licenseTarget, "creo-file-format-NOTICES.md"));
await copyFile(solidEdgeLicense, path.join(licenseTarget, "solidedge-file-format-LICENSE"));
await copyFile(stepFileFormatLicense, path.join(licenseTarget, "step-file-format-LICENSE"));
await copyFile(nxLicense, path.join(licenseTarget, "simaticnx-file-format-LICENSE"));
await copyFile(nxNotices, path.join(licenseTarget, "simaticnx-file-format-NOTICES.md"));

// Generated template literals can inherit trailing spaces from upstream shader
// sources. Keep the committed browser bundle clean and reproducible.
const bundled = await readFile(outfile, "utf8");
const normalized = bundled.replace(/[\t ]+$/gm, "").replace(/^ +(?=\t)/gm, "");
await writeFile(outfile, normalized, "utf8");
const stepWorkerBundled = await readFile(stepWorkerOutfile, "utf8");
const normalizedStepWorker = stepWorkerBundled.replace(/[\t ]+$/gm, "").replace(/^ +(?=\t)/gm, "");
await writeFile(stepWorkerOutfile, normalizedStepWorker, "utf8");

// Include lazy JS/WASM assets so decoder-only upgrades invalidate the runtime.
const vendorRoot = path.join(root, "public", "vendor");
const assets = {};
async function hashAssets(directory) {
  for (const item of (await readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    const file = path.join(directory, item.name);
    if (item.isDirectory()) await hashAssets(file);
    else if (/\.(?:m?js|wasm)$/.test(item.name)) assets[path.relative(vendorRoot, file).replaceAll("\\", "/")] = createHash("sha256").update(await readFile(file)).digest("hex");
  }
}
await hashAssets(vendorRoot);
const libraries = {};
for (const name of ["inventor-file-format", "step-file-format", "creo-file-format", "solidedge-file-format", "simaticnx-file-format", "catia-file-format", "fusion-file-format", "solidworks-file-format", "cad/electrical/electrical-file-formats"]) {
  const directory = name === "step-file-format" ? stepFileFormatRoot : path.join(root, "..", name);
  libraries[name] = {
    revision: execFileSync("git", ["rev-parse", "HEAD"], { cwd: directory, encoding: "utf8" }).trim(),
    modified: Boolean(execFileSync("git", ["status", "--porcelain", "--untracked-files=no"], { cwd: directory, encoding: "utf8" }).trim()),
  };
}
const packages = {};
for (const name of ["three", "@node-projects/acad-ts", "@jfk-solutions/demo3d-file-format", "rhino3dm", "web-ifc", "fflate", "7z-wasm"]) {
  packages[name] = JSON.parse(await readFile(path.join(root, "node_modules", name, "package.json"), "utf8")).version;
}
packages["opencascade.js"] = openCascadeVersion;
const version = createHash("sha256").update(JSON.stringify(assets)).digest("hex").slice(0, 16);
await writeFile(path.join(vendorRoot, "manifest.json"), JSON.stringify({ version, libraries, packages, assets }, null, 2) + "\n");
await writeFile(versionFile, `// Generated by scripts/build-vendor.mjs.\nexport const CAD_RUNTIME_VERSION = "${version}";\n`, "utf8");

const { size } = await stat(outfile);
const { size: stepWorkerSize } = await stat(stepWorkerOutfile);
console.log(`Bundled CAD runtime: ${(size / 1024 / 1024).toFixed(2)} MiB · STEP worker: ${(stepWorkerSize / 1024).toFixed(1)} KiB · ${version}`);

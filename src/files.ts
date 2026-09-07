type DirectoryPickerWindow = Window & {
  showDirectoryPicker?: (options?: { mode?: "read" }) => Promise<any>;
};

export function configureDirectoryInput(input: HTMLInputElement | null) {
  if (!input) return;
  input.setAttribute("webkitdirectory", "");
  input.setAttribute("directory", "");
}

function withRelativePath(file: File, path: string) {
  try {
    Object.defineProperty(file, "webkitRelativePath", { configurable: true, value: path });
    return file;
  } catch {
    const copy = new File([file], file.name, { type: file.type, lastModified: file.lastModified });
    Object.defineProperty(copy, "webkitRelativePath", { configurable: true, value: path });
    return copy;
  }
}

async function collectDirectoryFiles(directory: any, prefix: string, result: File[]) {
  const entries: [string, any][] = [];
  for await (const entry of directory.entries()) entries.push(entry);
  entries.sort(([left], [right]) => left.localeCompare(right, undefined, { numeric: true }));
  for (const [name, handle] of entries) {
    const path = `${prefix}/${name}`;
    if (handle.kind === "directory") await collectDirectoryFiles(handle, path, result);
    else if (handle.kind === "file") result.push(withRelativePath(await handle.getFile(), path));
  }
}

/** Uses Chrome's File System Access API when available. Undefined requests the synchronous input fallback. */
export function pickDirectoryFiles(): Promise<File[]> | undefined {
  const picker = (window as DirectoryPickerWindow).showDirectoryPicker;
  if (!picker) return undefined;
  return (async () => {
    try {
      const directory = await picker.call(window, { mode: "read" });
      const files: File[] = [];
      await collectDirectoryFiles(directory, directory.name || "workspace", files);
      return files;
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === "AbortError") return [];
      throw cause;
    }
  })();
}

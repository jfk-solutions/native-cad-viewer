import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Download } from "lucide-react";
import { parsePageRange } from "./formats/page-range";
import type { SplanPage } from "./formats/splan";

type Props = {
  current: SplanPage;
  pages: SplanPage[];
  disabled: boolean;
  onOpen: () => void;
  download: (blob: Blob, fileName: string) => void;
};

type Selection = "current" | "all" | "range";

export function SplanPdfExport({ current, pages, disabled, onOpen, download }: Props) {
  const heading = useId();
  const hint = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const controller = useRef<AbortController | null>(null);
  const [selection, setSelection] = useState<Selection>("current");
  const [range, setRange] = useState("");
  const [error, setError] = useState("");
  const [progress, setProgress] = useState<{ completed: number; total: number } | null>(null);

  useEffect(() => () => controller.current?.abort(), []);

  const close = () => {
    controller.current?.abort();
    controller.current = null;
    setProgress(null);
    dialog.current?.close();
  };

  const open = () => {
    onOpen();
    setSelection("current");
    setRange("");
    setError("");
    dialog.current?.showModal();
  };

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (controller.current) return;
    let selectedPages: SplanPage[];
    try {
      if (selection === "range") {
        const numbers = new Set(parsePageRange(range, pages.length));
        selectedPages = pages.filter((page) => numbers.has(page.index + 1));
      } else {
        selectedPages = selection === "all" ? pages : [current];
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      return;
    }

    const request = new AbortController();
    controller.current = request;
    setError("");
    const updateProgress = (completed: number) => setProgress({ completed, total: selectedPages.length });
    updateProgress(0);
    try {
      const { generateSplanPdf } = await import("./formats/splan-pdf");
      const name = current.sourcePath.split(/[\\/]/).pop()?.replace(/\.spl[78]$/i, "") || "sPlan";
      const pdf = await generateSplanPdf(selectedPages, name, request.signal, updateProgress);
      request.signal.throwIfAborted();
      const suffix = selectedPages.length === 1 ? `-sheet-${selectedPages[0].index + 1}` : selectedPages.length < pages.length ? "-selected" : "";
      download(pdf, `${name}${suffix}.pdf`);
      dialog.current?.close();
    } catch (cause) {
      if (!request.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (controller.current === request) {
        controller.current = null;
        if (!request.signal.aborted) setProgress(null);
      }
    }
  };

  return <>
    <div className="export-control">
      <button className="export-button" type="button" aria-label="Export PDF" aria-haspopup="dialog" title="Export PDF"
        disabled={disabled} onClick={open}>
        <Download size={16} /><span>Export PDF</span>
      </button>
    </div>
    <dialog ref={dialog} className="pdf-export-dialog" aria-labelledby={heading} onCancel={(event) => { event.preventDefault(); close(); }}>
      <form onSubmit={save}>
        <h2 id={heading}>Export drawing as PDF</h2>
        <fieldset disabled={Boolean(progress)} onChange={() => setError("")}>
          <legend>Sheets</legend>
          <label><input type="radio" name="pdf-sheets" checked={selection === "current"} onChange={() => setSelection("current")} />
            Current sheet ({current.index + 1}. {current.sheet.name})
          </label>
          <label><input type="radio" name="pdf-sheets" checked={selection === "all"} onChange={() => setSelection("all")} />
            All sheets ({pages.length})
          </label>
          <label><input type="radio" name="pdf-sheets" checked={selection === "range"} onChange={() => setSelection("range")} /> Custom range</label>
          {selection === "range" && <label className="pdf-export-range">
            Sheet numbers
            <input type="text" value={range} onChange={(event) => setRange(event.target.value)} aria-describedby={hint}
              aria-invalid={Boolean(error)} spellCheck={false} autoComplete="off" />
            <small id={hint}>Use commas and ranges, for example 1, 3-5.</small>
          </label>}
        </fieldset>
        {error && <p className="pdf-export-error" role="alert">{error}</p>}
        {progress && <p className="pdf-export-progress" role="status">Preparing PDF · {progress.completed} / {progress.total}</p>}
        <div className="pdf-export-actions">
          <button type="button" onClick={close}>Cancel</button>
          <button type="submit" disabled={Boolean(progress)}>Save PDF</button>
        </div>
      </form>
    </dialog>
  </>;
}

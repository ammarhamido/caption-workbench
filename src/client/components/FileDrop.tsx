import { FileText, Upload, X } from "lucide-react";
import { useId, useState, type DragEvent } from "react";
import { cn } from "cn";
import { Button } from "@/client/components/ui/button";
import { formatBytes } from "@/client/lib/format";

/** A drop area and file picker. `multiple` takes many files and zips. */
export function FileDrop({
  files,
  onChange,
  multiple = true,
  accept,
  testId = "file-input",
  label,
}: {
  files: File[];
  onChange: (files: File[]) => void;
  multiple?: boolean;
  accept?: string;
  testId?: string;
  label: string;
}) {
  const id = useId();
  const [over, setOver] = useState(false);

  function add(list: FileList | null) {
    if (!list) return;
    const picked = Array.from(list);
    onChange(multiple ? [...files, ...picked] : picked.slice(0, 1));
  }

  function drop(event: DragEvent) {
    event.preventDefault();
    setOver(false);
    add(event.dataTransfer.files);
  }

  return (
    <div className="space-y-2">
      <label
        htmlFor={id}
        onDragOver={(event) => {
          event.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
        className={cn(
          "flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-card px-4 py-8 text-center text-sm text-muted-foreground transition-colors hover:bg-muted/50",
          over && "border-primary bg-muted/50",
        )}
      >
        <Upload className="size-5" aria-hidden />
        <span className="font-medium text-foreground">{label}</span>
        <input
          id={id}
          type="file"
          className="sr-only"
          multiple={multiple}
          accept={accept}
          data-testid={testId}
          onChange={(event) => {
            add(event.target.files);
            event.target.value = "";
          }}
        />
      </label>
      {files.length > 0 ? (
        <ul className="divide-y divide-border rounded-xl border border-border bg-card text-sm">
          {files.map((file, index) => (
            <li key={`${file.name}-${index}`} className="flex items-center gap-3 py-1.5 pr-1.5 pl-4">
              <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 flex-1 truncate">{file.name}</span>
              <span className="shrink-0 text-muted-foreground">{formatBytes(file.size)}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`Remove ${file.name}`}
                onClick={() => onChange(files.filter((_, i) => i !== index))}
              >
                <X />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

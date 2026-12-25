import { useRef } from "react";
import { Upload } from "lucide-react";
import { btnPrimary } from "~/components/form";
import { cn } from "~/lib/utils";
import { MEDIA_ACCEPT, useUploads, type UploadTarget } from "./UploadProvider";

export function UploadButton({ target, label = "Upload", className }: { target: UploadTarget; label?: string; className?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const { add } = useUploads();
  return (
    <>
      <input
        ref={input} type="file" multiple hidden accept={target.media ? MEDIA_ACCEPT : undefined} data-upload-input
        onChange={(e) => { if (e.target.files?.length) add(Array.from(e.target.files), target); e.target.value = ""; }}
      />
      <button type="button" onClick={() => input.current?.click()} className={cn(btnPrimary, "gap-2 px-4", className)}><Upload className="size-4" aria-hidden />{label}</button>
    </>
  );
}

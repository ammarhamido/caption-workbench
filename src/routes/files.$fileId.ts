import { createFileRoute } from "@tanstack/react-router";
import { openFile } from "@/server/jobs";
import { isUuid, member, notFound } from "@/server/http";

const TYPES: Record<string, string> = {
  srt: "application/x-subrip; charset=utf-8",
  vtt: "text/vtt; charset=utf-8",
  txt: "text/plain; charset=utf-8",
  zip: "application/zip",
};

// A download of one of the member's own files. Admins get no other
// member's files here: the lookup is by owner.
export const Route = createFileRoute("/files/$fileId")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const user = await member(request);
        if (user instanceof Response) return user;
        if (!isUuid(params.fileId)) return notFound();
        const file = await openFile(user.id, params.fileId);
        if (!file) return notFound();
        const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
        const type =
          file.role === "output" ? (TYPES[extension] ?? "text/plain; charset=utf-8") : "application/octet-stream";
        return new Response(file.body, {
          headers: {
            "content-type": type,
            "content-length": String(file.size),
            "content-disposition": `attachment; filename="${file.name.replace(/[^\x20-\x7e]|["\\]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(file.name)}`,
            "cache-control": "private, no-store",
            "x-content-type-options": "nosniff",
          },
        });
      },
    },
  },
});

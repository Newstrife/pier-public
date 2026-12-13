export interface UploadOptions {
  readonly signal: AbortSignal;
  readonly onProgress: (percent: number) => void;
}

/** XHR reports actual upload progress. The API client supplies the same headers and checks the same response as fetch. */
export function uploadFile(path: string, headers: Record<string, string>, file: File, options: UploadOptions): Promise<Response> {
  return new Promise((resolve, reject) => {
    const { signal, onProgress } = options;
    signal.throwIfAborted();
    const request = new XMLHttpRequest();
    const abort = () => request.abort();
    request.upload.addEventListener("progress", (event) => {
      // Reserve completion for the server's acknowledgement.
      if (event.lengthComputable && event.total > 0) onProgress(Math.min(99, Math.floor((100 * event.loaded) / event.total)));
    });
    request.addEventListener("load", () => {
      if (request.status < 200) reject(new Error("Upload failed."));
      else resolve(new Response(request.responseText, { status: request.status }));
    });
    for (const event of ["error", "abort", "timeout"]) {
      request.addEventListener(event, () => reject(new Error("Upload interrupted.")));
    }
    request.addEventListener("loadend", () => signal.removeEventListener("abort", abort));
    request.open("POST", path);
    for (const [key, value] of Object.entries(headers)) request.setRequestHeader(key, value);
    signal.addEventListener("abort", abort, { once: true });
    request.send(file);
  });
}

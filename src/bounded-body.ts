/*
 * Response -> byte budget -> consumer.
 * Reject before passing the offending chunk to a decoder or parser.
 */
/** Count delivered bytes even when Content-Length is absent or misleading. */
export function boundedBody(response: Response, limit: number, overflow = new Error("Body too large")): ReadableStream<Uint8Array> {
  if (!response.body) throw new Error("Missing body");
  return response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    /** Stop the upstream reader before forwarding an oversized chunk. */
    transform(chunk, controller) {
      limit -= chunk.byteLength;
      if (limit < 0) throw overflow;
      controller.enqueue(chunk);
    },
  }));
}

/** The one span of a job of the atlas: the span of the work, with its error. */
import { SpanStatusCode, trace, type Span } from "@opentelemetry/api";
import { ATLAS_SCOPE } from "./gh.ts";

/** This function does `work` in one active span with the name `name`. The span keeps an error of the work, and the error goes on. */
export async function spanOf<T>(name: string, work: (span: Span) => Promise<T>): Promise<T> {
  return await trace.getTracer(ATLAS_SCOPE).startActiveSpan(name, async (span) => {
    try {
      return await work(span);
    } catch (error) {
      span.setAttribute("error.type", error instanceof Error ? error.name : "_OTHER");
      span.setStatus({ code: SpanStatusCode.ERROR, message: error instanceof Error ? error.message : String(error) });
      throw error;
    } finally {
      span.end();
    }
  });
}

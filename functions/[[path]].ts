import { app } from "../server/app";
import type { Bindings } from "../server/env";

/** Every dynamic request enters here. Static files are excluded in public/_routes.json. */
export const onRequest: PagesFunction<Bindings> = (context) =>
  app.fetch(context.request, context.env, { waitUntil: (p) => context.waitUntil(p), passThroughOnException: () => context.passThroughOnException(), props: {} });

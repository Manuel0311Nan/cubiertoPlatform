import * as Sentry from "@sentry/nextjs";
import { sentryOptions } from "./observability/sentry-options";

// Navegador. Sin grabación de sesiones ni formulario de opiniones: solo errores.
Sentry.init(sentryOptions(process.env.NEXT_PUBLIC_SENTRY_DSN));

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;

import * as Sentry from "@sentry/nextjs";
import { sentryOptions } from "./observability/sentry-options";

// Edge (middleware). Lo carga `instrumentation.ts`.
Sentry.init(sentryOptions(process.env.SENTRY_DSN ?? process.env.NEXT_PUBLIC_SENTRY_DSN));

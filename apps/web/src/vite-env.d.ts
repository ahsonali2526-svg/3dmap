/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** DSN of the Sentry or GlitchTip project for browser errors. Empty or unset: reporting is off. */
  readonly VITE_SENTRY_DSN?: string;
  /** Environment name attached to browser error reports. Defaults to the Vite mode. */
  readonly VITE_SENTRY_ENVIRONMENT?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

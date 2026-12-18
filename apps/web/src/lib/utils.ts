import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

/** Merge class names; later Tailwind utilities override earlier conflicting ones. */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

/**
 * Wraps text in Unicode first-strong isolates so that a Latin dataset title,
 * a shell command or a number keeps its own direction inside an Urdu
 * sentence, and the brackets around it stay where the translation put them.
 */
export function isolate(text: string): string {
  return `\u2068${text}\u2069`;
}

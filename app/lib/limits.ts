import { formatFileSize } from "~/lib/utils-format";

/** Storage quotas and upload sizes use 0 for "no limit" */
export const withinLimit = (value: number, limit: number) => limit === 0 || value <= limit;
export const formatLimit = (limit: number) => (limit === 0 ? "Unlimited" : formatFileSize(limit));

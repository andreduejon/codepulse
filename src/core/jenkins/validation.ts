import { HTTPS_URL_MAX_LENGTH, isValidHttpsUrl, parseHttpsUrl } from "../provider-settings";

export const JENKINS_JOB_URL_MAX_LENGTH = HTTPS_URL_MAX_LENGTH;

/** Configured job URL: HTTPS, no embedded credentials, no query/hash. */
export const isValidJenkinsJobUrl = isValidHttpsUrl;

/** Request URL: HTTPS, no embedded credentials. Query allowed for tree APIs. */
export const isSafeJenkinsRequestUrl = (value: string): boolean => parseHttpsUrl(value, true) !== null;

import { HTTPS_URL_MAX_LENGTH, isValidHttpsUrl, PROVIDER_TEXT_MAX_LENGTH } from "../provider-settings";

export const OPENSHIFT_SERVER_URL_MAX_LENGTH = HTTPS_URL_MAX_LENGTH;
export const OPENSHIFT_TEXT_MAX_LENGTH = PROVIDER_TEXT_MAX_LENGTH;
export const OPENSHIFT_NAMESPACE_MAX_LENGTH = 63;

const OPENSHIFT_NAMESPACE = /^[a-z0-9](?:[-a-z0-9]*[a-z0-9])?$/;

export const isValidOpenShiftServerUrl = isValidHttpsUrl;

export function isValidOpenShiftNamespace(value: string): boolean {
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= OPENSHIFT_NAMESPACE_MAX_LENGTH && OPENSHIFT_NAMESPACE.test(trimmed);
}

export function isValidOpenShiftText(value: string): boolean {
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= OPENSHIFT_TEXT_MAX_LENGTH;
}

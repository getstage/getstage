// Page addresses on getstage.co can hold secrets: portal and invite tokens in the path,
// sign-in state in the query. Analytics only gets the page and where the visitor came from.
const CAMPAIGN_PARAMS = /^(utm_[a-z]+|ref|via|gclid|fbclid|ttclid|twclid|msclkid|li_fat_id)$/;

export function cleanAnalyticsUrl(value: string) {
  const [beforeHash = ""] = value.split("#");
  const [address = "", query = ""] = beforeHash.split("?");
  const cleanAddress = address.replace(/\/(portal|invite)\/[^/]+/g, "/$1/hidden");
  const params = new URLSearchParams(query);
  for (const name of [...params.keys()]) {
    if (!CAMPAIGN_PARAMS.test(name)) params.delete(name);
  }
  const cleanQuery = params.toString();
  return cleanQuery ? `${cleanAddress}?${cleanQuery}` : cleanAddress;
}

/** Cleans every address in an event's properties, including nested ones ($set, $set_once). */
export function cleanAnalyticsProperties<T extends Record<string, unknown>>(properties: T): T {
  return Object.fromEntries(
    Object.entries(properties).map(([key, value]) => {
      if (typeof value === "string" && /^(https?:\/\/|\/)/.test(value)) return [key, cleanAnalyticsUrl(value)];
      if (value && typeof value === "object" && !Array.isArray(value)) {
        return [key, cleanAnalyticsProperties(value as Record<string, unknown>)];
      }
      return [key, value];
    }),
  ) as T;
}

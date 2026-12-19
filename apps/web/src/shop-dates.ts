type Style = 'date' | 'time' | 'customer';
const formats = new Map<string, Intl.DateTimeFormat>();

/** Reuse formatters across ledger rows without sharing an outlet's zone or language. */
export function shopDate(at: number, zone: string, language: 'en' | 'bn', style: Style) {
  const key = [zone,language,style].join('|');
  let format = formats.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat(language === 'bn' ? 'bn-BD' : 'en-GB', {
      timeZone: zone,
      ...(style === 'customer'
        ? { day:'numeric', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit' }
        : { dateStyle:'medium', timeStyle: style === 'time' ? 'short' : undefined }),
    });
    if (formats.size >= 24) formats.clear();
    formats.set(key,format);
  }
  return format.format(at);
}

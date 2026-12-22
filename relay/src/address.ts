/**
 * One address per mailbox, for comparing: lower case, without "+tag", and Gmail's dots and "googlemail" spelling
 * taken out. Never send to the result: it is only for "is this the same mailbox?".
 */
export function canon(address: string): string {
  const a = address.trim().toLowerCase().replace(/[.\-]+$/, '');
  const at = a.lastIndexOf('@');
  if (at < 1) return a;
  let local = a.slice(0, at);
  let domain = a.slice(at + 1);
  const plus = local.indexOf('+');
  if (plus > 0) local = local.slice(0, plus);
  if (domain === 'googlemail.com') domain = 'gmail.com';
  if (domain === 'gmail.com') local = local.replace(/\./g, '');
  return `${local}@${domain}`;
}

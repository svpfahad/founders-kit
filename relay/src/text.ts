// Comparing texts. Gmail and Outlook write down the same email each in its own way, and so does Outlook in its
// reading pane, in a quoted message and in the form of an answer.

const CALL_LINK = /(?:https?:\/\/)?((?:[\w-]{1,63}\.){0,4}(?:meet\.google\.com|zoom\.(?:us|com)|teams\.(?:microsoft|live)\.com|calendly\.com|cal\.com|webex\.com|whereby\.com|doodle\.com|bookings\.cloud\.microsoft|outlook\.office(?:365)?\.com)\/[^\s<>\])"']*)/giu;

/** A text's letters and digits. Links and pictures are left out: each mailbox writes the ones in a signature its own way. */
export const letters = (text: string): string =>
  text
    .replace(CALL_LINK, ' ') // compared on their own, in callLinks
    .replace(/(?:https?:\/\/|www\.|mailto:|cid:)[^\s<>\])]*/giu, ' ')
    .replace(/\[(?:image|cid)[^\]]{0,200}\]|[^\s<>[\]]{1,100}\.(?:png|jpe?g|gif)(?!\p{L})/giu, ' ')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');

/** The links to a call in a text, one by one, in one spelling. */
export const callLinks = (text: string): string =>
  [...new Set([...text.matchAll(CALL_LINK)].map((m) => (m[1] as string).toLowerCase().replace(/[.,;:!?/]+$/, '')))].sort().join(' ');

const MANY_IN_ADDRESS = /(?:^|[^a-z])(?:all|everyone|everybody|students?|staff|faculty|employees|members|users|alumni|class|groups?|lists?|team|dl)(?:[^a-z]|$)|students|faculty|employees|alumni|^all(?:staff|users|members)|announce|broadcast/i;
const MANY_IN_NAME = /(?:^|[^\p{L}])(?:all|everyone|everybody|students|staff|faculty|employees|members|alumni|announcements|mailing list|distribution list)(?:[^\p{L}]|$)|(?:^|[^\p{L}])[ول]?(?:ال)?(?:جميع|كافة|طلاب|طلبة|طالبات|منسوبي|منسوبو|موظفي|موظفو|موظفين|[أا]عضاء)(?:[^\p{L}]|$)/iu;

/**
 * Does this address or name sound like many people at once ("All Students", "arts-faculty@…")? Rather one too many:
 * the answer then waits for the founder. Company names often have "Group" in them, so that word counts in an address only.
 */
export const soundsLikeMany = (address: string, name = ''): boolean => MANY_IN_ADDRESS.test(address.split('@')[0] ?? '') || MANY_IN_NAME.test(name.replace(/<[^<>]*>/g, ' '));

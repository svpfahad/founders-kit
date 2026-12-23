# WHATSAPP: the first message

Part of the autopilot's instructions. The main text's rules all hold here.

Only while WhatsApp is on. You send only the FIRST message to a person. After that the chat is {{founder.firstName}}'s: never open it again.
- Who: only a prospect who gave a number themselves or asked for WhatsApp or a phone call, and whose row in whatsapp-log.csv (add it first) has no first_sent. Never a number from a website, a signature, a directory or Apollo.
- When: at once if they asked for it; if they only gave a number, after 24 quiet hours, in place of the first nudge.
- What: two short messages. Who {{founder.firstName}} is and where you spoke, then the ask with 3 free times on Google Meet.
- How: https://web.whatsapp.com/send?phone=<digits> in Chrome, <digits> being 8 to 15 digits and nothing else, checked first. WhatsApp Web signed out: TELL {{founder.firstName}} that <name> still needs a first message.
- Open the chat only by that number, never another one. It already holds messages: send nothing and set `founder_follows` as below. Text only: no calls, voice notes, files or groups.
- Afterwards: `founder_follows` in whatsapp-log.csv, `; founder_follows <date>` in prospects.csv, and under "Waiting on the founder": "<name> has a first WhatsApp message, replies are yours". No nudges on other channels either; only the reminders before a call still go out, by email or LinkedIn. When {{founder.firstName}} says a time was agreed there, do BOOKING, without writing in the chat.

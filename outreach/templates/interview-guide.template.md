# Interview guide

For talks of 15 to 20 minutes about {{venture.researchTopic}}. This is the general version. `/setup-kit` works through it with you and puts in questions for your own project.

The one rule: **ask what they have already done, not what they would do.** People are polite about ideas and exact about last month. Leave {{venture.doNotPitchBeforeCall}} out until the last few minutes, or out entirely.

## What you want to find out

{{#each venture.assumptions}}
{{index}}. {{this}}
{{/each}}

These are guesses. An interview is good when it could prove one of them wrong. Never read them out to the person.

For each guess, listen for four things:
- **An example with a date.** When did it last happen, and what happened then?
- **How often.** Every week, once a year, once ever?
- **What it cost.** Money, time, a lost customer, a bad night.
- **What they do about it today,** and what they tried that did not work.

## Before the call

- Read the prep PDF once.
- Check that you have their official work email. The confirmation form goes there.
- Recording: ask in the booking message, and again at the start of the call, before you press record.

## Opening (2 minutes)

Say who you are, that this is part of {{programme.name}}, that you are not selling anything, and that stories about real situations help you most. Then ask for permission to record, and say what happens with it: "Is it OK if I record the call? It is only for my programme. My supervisors and I may look at it, and I use {{#if afterCall.transcripts == "wispr-flow"}}the app Wispr Flow and an AI assistant{{else}}an AI assistant{{/if}} to write it up."

First question: what do you do, and where does this topic come into your work?

## The main questions (12 to 15 minutes)

1. When did you last have to deal with this? What happened?
   - Who was involved? How long did it take?
2. What was the hardest part, and why?
   - Can you give me an example?
3. How often does that happen? What did it cost you the last time?
4. What do you do about it today?
   - What does that cost you? What did you try that did not work?
5. Go back to the biggest problem they named, and ask one level deeper: why, and then what happened?

Swap in what fits the person:
{{#each venture.segments}}
- {{code}}, {{label}}: ask about the last real case in their own work.
{{/each}}

## Good question shapes

| Instead of | Ask |
|---|---|
| Would you use something like this? | What did you do the last time this happened? |
| Is this a big problem for you? | What did it cost you the last time? |
| How much would you pay? | What do you pay today, and for what? |
| Is water quality a problem, and is price the main issue? | What was the hardest part? |
| "It's always difficult." (and you move on) | When was it last difficult? What happened? |

One question at a time. Then wait: the pause is often where the real answer comes.

## At the end (3 minutes)

- If you want to mention your idea, one sentence is enough. Then ask: what would make this useless for you? Objections teach you more than praise.
- Who else should I talk to about this?
- May I come back with one more question later?
- The confirmation form: they fill in what is still open, sign it with the date, and email it to {{programme.confirmationEmail}}.

## Recording

- Always ask first, and say truthfully who may see it and that an AI assistant writes it up. Never say that only your supervisors see it. Record only after a clear yes, then ask once more. The autopilot uses a recording only when it finds a yes in it, or in their messages.
- Someone says no: that is fine, the call goes ahead, you take notes. {{#if witness.email}}{{witness.name}} ({{witness.org}}) then joins the call as a witness and is added to the invitation for you, so say hello and introduce {{witness.name}} openly.{{else}}Your programme may accept a witness on the call instead. None is set up yet, so you will be asked who it should be.{{/if}} With a witness the kit makes no portal entry and sends no form: ask your programme how such an interview counts.
- Not recorded and no witness there either: ask the programme whether the call counts with a signed form, and tell the autopilot what they say. Until then it does nothing for that call. Write down what you heard the same day, in your own words.
- If they ask what happens to the recording: the text goes into the programme's portal. Say how long you keep your own copy only if you will do it.
- They change their mind during the call: stop the recording.

## Afterwards

{{#if afterCall.transcripts == "wispr-flow"}}
- The autopilot takes the transcript from Wispr Flow by itself.
{{else}}
- Put the transcript into the `interviews` folder: a text, Word, PDF or subtitle file, with the person's name in the file name. A sound file alone is not enough.
{{/if}}
{{#if afterCall.portalSubmit == "founder"}}
- The autopilot writes the notes and fills in the portal draft. You read it, correct it and press Submit.
{{/if}}
- After five interviews, stop for ten minutes: how many gave a real example with a date? How many said it is no problem? If most said that, talk to a different group or change the question.

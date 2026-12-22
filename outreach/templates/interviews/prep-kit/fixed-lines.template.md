# Lines that stay the same

These parts are almost the same in every call: hello, about you, recording, the form, goodbye. You will know them by heart after two or three calls, and that is why they sound natural. Every call script takes them from here, word for word.

**This file is yours.** Change a line until you would really say it. `/setup-kit` goes through them with you. Where you see [ ], put your own words in. Nobody else changes this file.

**Two things must stay true, however you say them:**
- Recording: it is only for the programme, you and the programme's supervisors may see it, and {{#if afterCall.transcripts == "wispr-flow"}}the app Wispr Flow and an AI assistant write{{else}}an AI assistant writes{{/if}} it up. Never say that only you or only your supervisors see it. Press record after their yes, then ask once more: the autopilot uses a recording only when it finds a yes in it or in their messages.
- The form: they fill in what is still open, sign it with the date, and email it to the programme ({{programme.confirmationEmail}}).

## English

**Hello**
- Online: Hi <name>, good to meet you! Can you hear me okay?
- In person: Hi <name>, good to meet you! Thanks for making time.

**About you**
- So, quickly about me. I'm {{founder.firstName}}, {{founder.studentLine}}.
- I'm in a program at the university called {{programme.name}}. The first thing they make us do is talk to people who really do the work, before we build anything.
- My topic is {{venture.shortTopic}}. I'm not selling anything, I just want to understand how it goes for you.

**Recording, online**
- Is it OK if I record the call? It is only for my program. My supervisors and I may look at it, and I use {{#if afterCall.transcripts == "wispr-flow"}}the app Wispr Flow and an AI assistant{{else}}an AI assistant{{/if}} to write it up.
- If yes: Perfect, thank you. Okay, it's recording now. Still fine with you?
- If no: No problem at all, I'll just take notes.

**Recording, in person**
- Is it OK if I record on my phone? It is only for my program. My supervisors and I may look at it, and I use {{#if afterCall.transcripts == "wispr-flow"}}the app Wispr Flow and an AI assistant{{else}}an AI assistant{{/if}} to write it up. If not, that's totally fine, I'll just write.

**When a witness joins**
- <witness> from <organisation> is with us today, because we don't record this. It's only so that somebody can confirm we talked.

**An easy way out** (after a question about their company)
- Only if you can say.

**The form**
- One last thing. The program needs a signed form that confirms we talked.
- Please fill in what's still open, sign it with the date, and email it to the program. You'll get it at your work email, and the address is in there.
- No work email yet: What's your work email? You'll get it there.

**Goodbye**
- Thank you, <name>, that helped me a lot. When I finish all my interviews I'll send you what I found, if you like.

## العربية

Every line is written so that it works for a woman and for a man, whoever speaks and whoever listens. Keep that when you change one.

**السلام**
- أونلاين: السلام عليكم، هلا <الاسم>! الصوت واضح عندك؟
- حضوري: السلام عليكم <الاسم>، شكرًا على وقتك.

**التعريف**
- أعرّفك بنفسي بسرعة. أنا [اسمك]، أدرس [تخصصك] في [جامعتك].
- أنا في برنامج بالجامعة اسمه {{programme.name}}. وأول شي يطلبونه منا إننا نسمع من الناس اللي يشتغلون في المجال، قبل ما نبني أي شي.
- موضوعي [موضوعك في كلمتين]. ما أبيع شي، بس ودي أفهم كيف يمشي الشغل عندك.

**التسجيل، أونلاين**
{{#if afterCall.transcripts == "wispr-flow"}}
- عادي أسجل المكالمة؟ التسجيل للبرنامج بس. ممكن نشوفه أنا والمشرفين على البرنامج، وتطبيق Wispr Flow يفرّغه، ومساعد ذكاء اصطناعي يكتب لي الملاحظات منه.
{{else}}
- عادي أسجل المكالمة؟ التسجيل للبرنامج بس. ممكن نشوفه أنا والمشرفين على البرنامج، ومساعد ذكاء اصطناعي يكتب لي الملاحظات منه.
{{/if}}
- إذا وافق الشخص: ممتاز، شكرًا لك. الحين بدأ التسجيل، عادي عندك؟
- إذا رفض الشخص: ولا يهمك، بكتب ملاحظات بس.

**التسجيل، حضوري**
{{#if afterCall.transcripts == "wispr-flow"}}
- عادي أسجل بالجوال؟ التسجيل للبرنامج بس. ممكن نشوفه أنا والمشرفين على البرنامج، وتطبيق Wispr Flow يفرّغه، ومساعد ذكاء اصطناعي يكتب لي الملاحظات منه. وإذا لا، عادي جدًا، بكتب ملاحظات.
{{else}}
- عادي أسجل بالجوال؟ التسجيل للبرنامج بس. ممكن نشوفه أنا والمشرفين على البرنامج، ومساعد ذكاء اصطناعي يكتب لي الملاحظات منه. وإذا لا، عادي جدًا، بكتب ملاحظات.
{{/if}}

**إذا فيه شاهد**
- معنا اليوم <اسم الشاهد> من <الجهة>، لأننا ما بنسجل. بس عشان يكون فيه أحد يأكد إننا تكلمنا.

**مخرج سهل** (بعد سؤال عن الشركة)
- بس إذا ينقال.

**الورقة**
- آخر شي. البرنامج يحتاج ورقة موقّعة تأكد إننا تكلمنا.
- الباقي عليك: تعبئة الناقص، والتوقيع مع التاريخ، وإرسالها لإيميل البرنامج. بتوصلك على إيميل العمل، والعنوان مكتوب فيه.
- إذا ما عندي إيميل العمل: وش إيميل العمل حقك؟ بتوصلك عليه.

**الختام**
- شكرًا لك <الاسم>، استفدت كثير. وإذا خلصت المقابلات كلها برسل لك وش طلع معي، إذا يهمك.

/**
 * What the server would send along: the made-up example and the rules, as they are in
 * kit.config.example.json and scripts/kit-config.mjs. A test compares them.
 */
import type { KitConfig, KitRules } from '../../../../../scripts/kit-config.mjs';

export const EXAMPLE: KitConfig = {
  "founder": {
    "fullName": "Sara Example",
    "firstName": "Sara",
    "signature": "Sara Example, Mechanical Engineering, KFUPM",
    "background": "a mechanical engineering student at KFUPM and a founder in a startup programme",
    "studentLine": "a mechanical engineering student at KFUPM in Saudi Arabia"
  },
  "email": {
    "gmail": "sara.example@gmail.com",
    "university": "s200000000@kfupm.edu.sa",
    "subjectMarker": "KFUPM student research",
    "sendFromUniversity": false
  },
  "venture": {
    "name": "Example Venture",
    "oneLiner": "low-cost water desalination membranes for small farms",
    "researchTopic": "how farms in the Eastern Province get and treat water today",
    "shortTopic": "farm water",
    "doNotPitchBeforeCall": "the membrane idea itself",
    "whoCounts": "anyone who runs, supplies, maintains or researches farm water systems in Saudi Arabia",
    "segments": [
      {
        "code": "A",
        "label": "farm owners and managers",
        "examples": "date farms, greenhouse operators"
      },
      {
        "code": "B",
        "label": "suppliers and installers",
        "examples": "RO unit sellers, well drillers"
      },
      {
        "code": "C",
        "label": "researchers and officials",
        "examples": "university water centres, ministry staff"
      }
    ],
    "declineAsk": "a colleague who handles water for the farm",
    "assumptions": [
      "Small farms lose money or crops because their water is too salty",
      "Farm owners would pay for a treatment unit they can maintain themselves",
      "Suppliers would stock and install a new kind of membrane"
    ]
  },
  "outreachFolder": "~/FounderProject/stage-02-customer-discovery",
  "neverWriteTo": [],
  "neverRead": [
    "~/FounderProject/programme"
  ],
  "programme": {
    "name": "Example Founders Programme",
    "stageName": "Customer Discovery",
    "portalUrl": "https://portal.example.com/interviews",
    "interviewsNeeded": 15,
    "dueDate": "2027-03-31",
    "confirmationEmail": "programme@example.com",
    "writtenAnswers": false
  },
  "witness": {
    "name": "",
    "org": "",
    "email": ""
  },
  "calls": {
    "days": [
      "Sun",
      "Mon",
      "Tue",
      "Wed",
      "Thu"
    ],
    "start": "09:00",
    "end": "22:00",
    "minutes": 30,
    "gapMinutes": 30,
    "minLeadHours": 18,
    "windowDays": 14
  },
  "channels": {
    "linkedin": false,
    "email": true,
    "whatsapp": false,
    "apollo": false
  },
  "limits": {
    "emailsPer24h": 50,
    "emailsPerRun": 7,
    "linkedinNewPerDay": 7,
    "linkedinNewPerRun": 2,
    "bookingsPer24h": 3
  },
  "schedule": {
    "cron": "*/30 8-21 * * *",
    "fullRunEveryHours": 2
  },
  "models": {
    "autopilot": "claude-sonnet-5-6",
    "briefs": "opus",
    "briefsEffort": "high"
  },
  "afterCall": {
    "portalSubmit": "founder",
    "transcripts": "manual"
  },
  "hq": true,
  "calendar": {
    "ignoreCalendars": [],
    "freeBusyOnlyCalendars": []
  }
};

export const RULES: KitRules = {
  "maxLength": {
    "founder.fullName": 80,
    "founder.firstName": 80,
    "founder.signature": 200,
    "founder.background": 200,
    "founder.studentLine": 200,
    "email.gmail": 200,
    "email.university": 200,
    "email.subjectMarker": 80,
    "venture.name": 80,
    "venture.oneLiner": 400,
    "venture.researchTopic": 400,
    "venture.shortTopic": 80,
    "venture.doNotPitchBeforeCall": 400,
    "venture.whoCounts": 400,
    "venture.segments.*.label": 80,
    "venture.segments.*.examples": 200,
    "venture.declineAsk": 400,
    "venture.assumptions.*": 400,
    "outreachFolder": 300,
    "neverRead.*": 300,
    "neverWriteTo.*": 200,
    "programme.name": 80,
    "programme.stageName": 80,
    "programme.portalUrl": 200,
    "programme.confirmationEmail": 200,
    "witness.name": 80,
    "witness.org": 80,
    "witness.email": 200,
    "models.autopilot": 60,
    "models.briefs": 60,
    "calendar.ignoreCalendars.*": 200,
    "calendar.freeBusyOnlyCalendars.*": 200
  },
  "numbers": {
    "programme.interviewsNeeded": {
      "min": 1,
      "max": 100
    },
    "calls.minutes": {
      "min": 10,
      "max": 180
    },
    "calls.gapMinutes": {
      "min": 0,
      "max": 240
    },
    "calls.minLeadHours": {
      "min": 0,
      "max": 336
    },
    "calls.windowDays": {
      "min": 1,
      "max": 60
    },
    "limits.emailsPer24h": {
      "min": 1,
      "max": 200
    },
    "limits.emailsPerRun": {
      "min": 1,
      "max": 50
    },
    "limits.linkedinNewPerDay": {
      "min": 0,
      "max": 20
    },
    "limits.linkedinNewPerRun": {
      "min": 0,
      "max": 10
    },
    "limits.bookingsPer24h": {
      "min": 1,
      "max": 20
    },
    "schedule.fullRunEveryHours": {
      "min": 1,
      "max": 24
    }
  },
  "items": {
    "venture.segments": {
      "min": 1,
      "max": 6
    },
    "venture.assumptions": {
      "min": 1,
      "max": 5
    },
    "calls.days": {
      "min": 1,
      "max": 7
    },
    "neverRead": {
      "min": 0,
      "max": 10
    },
    "neverWriteTo": {
      "min": 0,
      "max": 100
    },
    "calendar.ignoreCalendars": {
      "min": 0,
      "max": 50
    },
    "calendar.freeBusyOnlyCalendars": {
      "min": 0,
      "max": 50
    }
  },
  "caps": {
    "emailsPer24h": 200,
    "emailsPerRun": 50,
    "linkedinNewPerDay": 20,
    "linkedinNewPerRun": 10,
    "bookingsPer24h": 20
  },
  "limitPresets": [
    {
      "id": "careful",
      "label": "Careful",
      "detail": "Half the normal amounts: up to 50 emails a day and 7 new LinkedIn contacts a day.",
      "limits": {
        "emailsPer24h": 50,
        "emailsPerRun": 7,
        "linkedinNewPerDay": 7,
        "linkedinNewPerRun": 2,
        "bookingsPer24h": 3
      }
    },
    {
      "id": "normal",
      "label": "Normal",
      "detail": "Up to 100 emails a day and 15 new LinkedIn contacts a day.",
      "limits": {
        "emailsPer24h": 100,
        "emailsPerRun": 15,
        "linkedinNewPerDay": 15,
        "linkedinNewPerRun": 5,
        "bookingsPer24h": 6
      }
    }
  ],
  "timetablePresets": [
    {
      "id": "half-hour",
      "label": "Every 30 minutes, 08:00 to 21:59",
      "cron": "*/30 8-21 * * *"
    },
    {
      "id": "hour",
      "label": "Every hour, 08:00 to 21:59",
      "cron": "0 8-21 * * *"
    },
    {
      "id": "two-hours",
      "label": "Every 2 hours, 08:00 to 21:59",
      "cron": "0 8-21/2 * * *"
    }
  ],
  "minMinutesBetweenRuns": 15,
  "days": [
    "Sun",
    "Mon",
    "Tue",
    "Wed",
    "Thu",
    "Fri",
    "Sat"
  ],
  "efforts": [
    "low",
    "medium",
    "high",
    "xhigh",
    "max"
  ],
  "portalSubmit": [
    "founder",
    "autopilot"
  ],
  "transcripts": [
    "manual",
    "wispr-flow"
  ],
  "labels": {
    "": "Settings file",
    "founder.fullName": "Full name",
    "founder.firstName": "First name",
    "founder.signature": "Email signature",
    "founder.background": "Who you are",
    "founder.studentLine": "Student line",
    "email.gmail": "Gmail address",
    "email.university": "University email",
    "email.subjectMarker": "Email subject words",
    "email.sendFromUniversity": "Send from the university address",
    "venture.name": "Project name",
    "venture.oneLiner": "Project in one line",
    "venture.researchTopic": "Research topic",
    "venture.shortTopic": "Short topic",
    "venture.doNotPitchBeforeCall": "What not to mention before a call",
    "venture.whoCounts": "Who counts as a useful person",
    "venture.segments": "Groups of people",
    "venture.segments.*.code": "Group letter",
    "venture.segments.*.label": "Group name",
    "venture.segments.*.examples": "Group examples",
    "venture.declineAsk": "What to ask someone who says no",
    "venture.assumptions": "Assumptions",
    "venture.assumptions.*": "Assumption",
    "outreachFolder": "Project files folder",
    "neverRead": "Folders never to be read",
    "neverRead.*": "Folder never to be read",
    "neverWriteTo": "Never write to",
    "neverWriteTo.*": "Address or domain never to write to",
    "programme.name": "Programme name",
    "programme.stageName": "Stage name",
    "programme.portalUrl": "Portal address",
    "programme.interviewsNeeded": "Interviews needed",
    "programme.dueDate": "Due date",
    "programme.confirmationEmail": "Confirmation email address",
    "programme.writtenAnswers": "Interviews in writing",
    "witness.name": "Witness name",
    "witness.org": "Witness organisation",
    "witness.email": "Witness email",
    "calls.days": "Call days",
    "calls.start": "Calls from",
    "calls.end": "Calls until",
    "calls.minutes": "Call length in minutes",
    "calls.gapMinutes": "Minutes between calls",
    "calls.minLeadHours": "Hours of notice",
    "calls.windowDays": "Days ahead for booking",
    "channels.linkedin": "LinkedIn",
    "channels.email": "Email",
    "channels.whatsapp": "WhatsApp",
    "channels.apollo": "Apollo",
    "limits.emailsPer24h": "Emails per day",
    "limits.emailsPerRun": "Emails per run",
    "limits.linkedinNewPerDay": "New LinkedIn contacts per day",
    "limits.linkedinNewPerRun": "New LinkedIn contacts per run",
    "limits.bookingsPer24h": "Calls booked per day",
    "schedule.cron": "Timetable",
    "schedule.fullRunEveryHours": "Hours between full runs",
    "models.autopilot": "Autopilot model",
    "models.briefs": "Call script model",
    "models.briefsEffort": "Call script effort",
    "afterCall.portalSubmit": "Who presses Submit",
    "afterCall.transcripts": "Transcripts",
    "hq": "Uses HQ",
    "calendar.ignoreCalendars": "Calendars to ignore",
    "calendar.ignoreCalendars.*": "Calendar to ignore",
    "calendar.freeBusyOnlyCalendars": "Calendars that only show busy times",
    "calendar.freeBusyOnlyCalendars.*": "Calendar that only shows busy times"
  }
};

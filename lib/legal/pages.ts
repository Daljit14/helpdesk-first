/**
 * Draft legal pages. They describe what the code does today; a lawyer still has
 * to review them (SETUP-NOTES-R7.md). When behaviour changes, change these too.
 */
export type LegalSection = {
  heading: string;
  body?: string[];
  list?: string[];
  table?: { head: string[]; rows: string[][] };
};
export type LegalPage = {
  title: string;
  description: string;
  sections: LegalSection[];
};

const ASK = "To ask about any of this, open a support ticket.";

export const LEGAL_PAGES = {
  privacy: {
    title: "Privacy policy",
    description: "What we collect, why, who sees it, and your choices.",
    sections: [
      {
        heading: "What we collect",
        list: [
          "Your account: name, email address, how you sign in, and your job title and main device if you give them. Passwords are stored only in scrambled (hashed) form.",
          "What you tell us: problems you describe, answers to questions, ticket messages, ratings, and files you upload.",
          "How you use guides: bookmarks, completed steps, and guide ratings.",
          "Basic usage: pages viewed and guides opened, tied to a random ID that lasts 24 hours, not to your name.",
          "Notification details, if you turn on push notifications.",
        ],
      },
      {
        heading: "Why we use it",
        list: [
          "To find fixes for your IT problem and answer your tickets.",
          "To keep accounts secure and stop misuse.",
          "To see which guides work and improve them.",
        ],
        body: ["We don't sell your data or use it for advertising."],
      },
      {
        heading: "How AI is used",
        body: [
          "When you use the Support Assistant or send a ticket, the text you write is sent to Anthropic, whose Claude model suggests a fix, asks a question, or passes you to a person. The assistant can be wrong. You can ask for a person at any time.",
          "Don't enter passwords, security codes, or confidential information.",
        ],
      },
      {
        heading: "Who can see it",
        body: [
          "You, the support staff and administrators of your organization, and the companies that run parts of this service for us, listed under Service providers.",
        ],
      },
      {
        heading: "How long we keep it",
        list: [
          "Tickets and messages: until you delete your account or your organization asks us to remove them. There is no automatic deletion today.",
          "Uploaded files: up to one year by default. Your organization can choose a different period or place a legal hold.",
          "Page-view records: 30 days, then only daily totals.",
        ],
      },
      {
        heading: "Your choices",
        body: [
          "You can ask for a copy of your data, a correction, or deletion of your account.",
          "After deletion, your organization keeps a record that each ticket existed, with its category, dates and staff replies, plus security audit records that identify you only by a random ID. Files under legal hold are kept until the hold ends.",
          ASK,
        ],
      },
    ],
  },
  terms: {
    title: "Terms of use",
    description: "The rules for using HelpDesk First.",
    sections: [
      {
        heading: "What this service is",
        body: [
          "HelpDesk First gives first-line IT guidance and passes problems to support staff. It isn't an emergency service, and it doesn't replace your organization's own IT rules.",
        ],
      },
      {
        heading: "Using it responsibly",
        list: [
          "Only change devices and accounts you're allowed to change.",
          "Don't enter other people's personal information unless the problem needs it.",
          "Never enter passwords, security codes, or recovery keys.",
          "Don't upload harmful files, try to break the service, or get around its limits.",
          "Keep your sign-in to yourself.",
        ],
      },
      {
        heading: "AI suggestions",
        body: [
          "Some answers are written by AI and can be wrong. Read each step before you follow it, back up anything important, and stop and ask for a person if something looks unsafe.",
        ],
      },
      {
        heading: "Your content",
        body: [
          "What you write and upload stays yours. You let us and your organization use it to solve your problem and improve support guides.",
        ],
      },
      {
        heading: "Ending access",
        body: [
          "You can stop using the service at any time. We or your organization can suspend an account that breaks these terms.",
        ],
      },
      {
        heading: "Still to be written by a lawyer",
        body: [
          "The legal name of the operator, warranties and liability, governing law, and how changes are announced.",
        ],
      },
    ],
  },
  cookies: {
    title: "Cookies",
    description: "What we store in your browser.",
    sections: [
      {
        heading: "Cookies we set",
        table: {
          head: ["Name", "What it does", "Lasts"],
          rows: [
            ["sb-…-auth-token", "Keeps you signed in", "Until you log out"],
            ["hd_admin", "Staff console sign-in", "8 hours"],
            [
              "hd_sid",
              "Random ID that counts visits without your name",
              "24 hours",
            ],
          ],
        },
      },
      {
        heading: "Stored on your device",
        body: [
          "Your browser also remembers your theme, recent guides, guide progress, unfinished messages, and Toolkit results. Clearing this site's data in your browser removes them.",
        ],
      },
      {
        heading: "Advertising",
        body: ["We don't use advertising or cross-site tracking cookies."],
      },
    ],
  },
  "service-providers": {
    title: "Service providers",
    description: "Companies that process data to run HelpDesk First.",
    sections: [
      {
        heading: "Always used",
        table: {
          head: ["Company", "What for", "What it handles"],
          rows: [
            ["Vercel", "Hosting", "All traffic to the site"],
            [
              "Supabase",
              "Database, sign-in and files (US East)",
              "Accounts, tickets, messages, uploads",
            ],
            [
              "Anthropic",
              "AI answers",
              "Text you send to the assistant or in a ticket",
            ],
            [
              "Upstash",
              "Usage limits",
              "User IDs and network addresses, for a short time",
            ],
          ],
        },
      },
      {
        heading: "Used for some features",
        table: {
          head: ["Company", "What for", "What it handles"],
          rows: [
            ["Brevo or Resend", "Email", "Email address and message"],
            ["Google", "Sign in with Google", "Name and email address"],
            [
              "Your browser's maker",
              "Push notifications",
              "Notification address and encrypted text",
            ],
            ["Sentry", "Error reports, when switched on", "Technical details"],
          ],
        },
      },
    ],
  },
} satisfies Record<string, LegalPage>;

export type LegalSlug = keyof typeof LEGAL_PAGES;

export const LEGAL_LINKS = (Object.keys(LEGAL_PAGES) as LegalSlug[]).map(
  (slug) => ({ href: `/legal/${slug}`, label: LEGAL_PAGES[slug].title })
);

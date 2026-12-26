// The page answers a question of the agent, on the same connection of the hook that also asks for the permissions.

export type QuestionPart = {
  readonly question: string;
  readonly header: string;
  readonly options: readonly { readonly label: string; readonly description: string }[];
  readonly acceptsSeveral: boolean;
};

// "sent" is an answer of the page that the conversation doesn't have yet. After 10 seconds, the user should look at the terminal.
// "waitEnded" is a question that only the terminal answers now.
export type OpenQuestion = {
  readonly request: string;
  readonly askedAtMilliseconds: number;
  readonly parts: number;
  readonly answer: { readonly kind: "here" | "waitEnded" } | { readonly kind: "sent"; readonly atMilliseconds: number };
};

// The conversation has the answer in the first two, and in the last one nobody knows if there was one.
export type ClosedQuestion = { readonly request: string; readonly closedAtMilliseconds: number; readonly how: "answeredHere" | "answeredInTerminal" | "notKnown" };

// Never a text of the question. The page asks for it with "request". Without "open", a question that the bot has is only in the terminal.
// "off" is the configuration, which can turn it on, and "agentCannot" is an agent without this.
// "afterReopening" is a bot that opened before the app received its questions.
export type BotQuestions = {
  readonly place: "here" | "off" | "agentCannot" | "afterReopening" | "ownSettings";
  readonly open: OpenQuestion | null;
  readonly last: ClosedQuestion | null;
};

export type QuestionContent = {
  readonly request: string;
  // The whole request as the agent wrote it. The page sends it back without a change.
  readonly input: string;
  readonly parts: readonly QuestionPart[];
};

// The options have their exact labels. "text" is what the user wrote, alone or, when several are accepted, with the options.
export type PartAnswer = { readonly question: string; readonly options: readonly string[]; readonly text: string | null };

export type AnswerQuestionRequest = { readonly request: string; readonly input: string; readonly answers: readonly PartAnswer[] };

export type GivenAnswer = { readonly question: string; readonly answer: string | null };

// "alreadyAnswered" has the answer that counts, and "sent" in "from" is one of the page that the conversation doesn't have yet.
export type AnsweredQuestion = { readonly kind: "sent" | "closed" } | { readonly kind: "alreadyAnswered"; readonly from: "page" | "terminal" | "sent"; readonly answers: readonly GivenAnswer[] };

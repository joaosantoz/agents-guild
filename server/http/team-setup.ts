import type { CreateSetupAnswer, CreateSetupRequest, SetupRefusalDetails, TeamSetupAnswer } from "../../contract/team-setup.ts";
import type { SetupCreation } from "../core/team/setup-creation.ts";
import type { TeamSetup } from "../core/team/team-setup.ts";
import { failure, failures } from "./answers.ts";
import type { Answer, Route } from "./routes.ts";
import { cardPrefixTaken, categoryRefusals, creationRefusals, projectNameTaken, withDetails } from "./team.ts";

type Refused = Extract<SetupCreation, { readonly kind: "refused" }>;
type NotStarted = Exclude<SetupCreation["kind"], "created" | "refused">;

const fieldsOf = (value: unknown): Readonly<Record<string, unknown>> => (typeof value === "object" && value !== null ? { ...value } : {});
const isPlace = (value: unknown): value is { readonly project: string; readonly name: string } => typeof fieldsOf(value)["project"] === "string" && typeof fieldsOf(value)["name"] === "string";
const isBot = (value: unknown): value is CreateSetupRequest["bots"][number] => isPlace(value) && typeof fieldsOf(value)["folder"] === "string" && typeof fieldsOf(value)["reusesFolder"] === "boolean";
const isText = (value: unknown): value is string => typeof value === "string";

function choiceIn(body: unknown): CreateSetupRequest | null {
  const { mark, projects, categories, bots } = fieldsOf(body);
  if (typeof mark !== "string" || !Array.isArray(projects) || !Array.isArray(categories) || !Array.isArray(bots)) return null;
  if (!projects.every(isText) || !categories.every(isPlace) || !bots.every(isBot)) return null;
  return projects.length + categories.length + bots.length > 0 ? { mark, projects, categories, bots } : null;
}

const refusals: Readonly<Record<Exclude<Refused["reason"], "nameTaken">, Answer>> = {
  ...creationRefusals,
  cardPrefixTaken,
  categoryNotFound: failure(409, "category_not_found", "The category of this bot doesn't exist here. Create it too."),
  categoryNameTaken: categoryRefusals.nameTaken,
  invalidCategoryName: categoryRefusals.invalidName,
  folderChanged: failure(409, "folder_changed", "The folder of this bot isn't the one that the page showed. It became a link, or a link to it changed."),
  modelsNotRead: failure(503, "models_not_read", "The agent of this bot didn't give its list of models. Try again."),
  leadCircle: failure(409, "lead_circle", "The lead of this bot would make it lead itself, directly or through others."),
  modelNotOffered: failure(409, "model_not_offered", "The agent of this bot doesn't offer this model with this effort."),
};

const notStarted: Readonly<Record<NotStarted, Answer>> = {
  fileChanged: failure(409, "setup_changed", "The file of the team changed after the page showed it. Nothing was created."),
  notInFile: failure(400, "not_in_setup", "Something that was chosen isn't in the file. Nothing was created."),
};

const answerOf = ({ part, reason }: Refused): Answer => {
  if (reason !== "nameTaken") return refusals[reason];
  return part.kind === "project" ? projectNameTaken : creationRefusals.nameTaken;
};

function answerTo(created: SetupCreation): Answer {
  if (created.kind === "created") return { status: 201, body: { bots: created.bots, leadsLeftOut: created.leadsLeftOut } satisfies CreateSetupAnswer };
  if (created.kind !== "refused") return notStarted[created.kind];
  return withDetails(answerOf(created), { part: created.part } satisfies SetupRefusalDetails);
}

export const teamSetupRoutes = (read: TeamSetup, create: (choice: CreateSetupRequest) => Promise<SetupCreation>): readonly Route[] => [
  { method: "GET", pattern: "/api/team/setup", answer: async () => ({ status: 200, body: (await read()) satisfies TeamSetupAnswer }) },
  {
    method: "POST",
    pattern: "/api/team/setup/create",
    answer: async ({ body }) => {
      const choice = choiceIn(body);
      return choice ? answerTo(await create(choice)) : failures.invalidBody;
    },
  },
];

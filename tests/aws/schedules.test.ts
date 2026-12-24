// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";

test("every scheduled endpoint has an AWS schedule, at the time Vercel used", () => {
  const template = readFileSync("infra/aws/support.yaml", "utf8");
  const schedules = new Map(
    [
      ...template.matchAll(
        /cron\((\d+) (\d+) \* \* \? \*\)[\s\S]*?"job":"([a-z-]+)"/g
      ),
    ].map(([, minute, hour, job]) => [job, `${minute} ${hour} * * *`])
  );
  expect([...schedules.keys()].sort()).toEqual(
    readdirSync("app/api/cron", { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort()
  );
  const { crons } = JSON.parse(readFileSync("vercel.json", "utf8")) as {
    crons: { path: string; schedule: string }[];
  };
  for (const cron of crons) {
    expect(schedules.get(cron.path.split("/").at(-1)!)).toBe(cron.schedule);
  }
});

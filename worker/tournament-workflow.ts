import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { advance, decide, seedBracket, type Pair } from "./bracket";
import { newCode } from "./crypto";
import { DEFAULT_MAP, loadMap } from "./maps";
import { SQL } from "./sql";
import { readBracket, type Entrant } from "./tournaments";
import { Tracer } from "./trace";

export class TournamentWorkflow extends WorkflowEntrypoint<Env> {
  async run(event: WorkflowEvent<unknown>, step: WorkflowStep) {
    const id = event.instanceId;
    const { rules, games, map, first } = await step.do("seed bracket", async () => {
      const data = await readBracket(this.env, id);
      if (!data || data.entrants.length !== data.rules.size) throw new Error("Incomplete field");
      const map = await loadMap(this.env, DEFAULT_MAP, new Tracer(null));
      return { rules: data.rules, games: data.games, map, first: seedBracket(data.rules.size) };
    });

    // #region snippet:workflow-stage
    let pairs = first;
    for (let stage = 1; ; stage++) {
      // Cache the candidate codes before starting anything. A retry uses the same objects.
      const codes = await step.do(`codes ${stage}`, async () => pairs.map((_, i) => {
        const existing = games.find((g) => g.stage === stage && g.slot === i + 1);
        return existing ? [existing.code] : Array.from({ length: 5 }, newCode);
      }));
      const matches = await Promise.all(pairs.map((pair, i) => step.do(`start ${stage}-${i + 1}`, async () => {
        const slot = i + 1;
        // Read names only when seating the players. A deleted account leaves its seed behind.
        const { results: entrants } = await this.env.DB.prepare(SQL.entrants).bind(id).all<Entrant>();
        for (const code of codes[i]!) {
          const started = await this.env.MATCH.getByName(code).startDuel({
            id, stage, slot, code, map, rules, solar: entrants[pair.solar - 1]!, cobalt: entrants[pair.cobalt - 1]!,
          });
          if (!started) continue;
          await this.env.DB.prepare(SQL.fixture).bind(id, stage, slot, code, pair.solar, pair.cobalt).run();
          return code;
        }
        throw new Error("No free match code");
      })));
      const winners = await Promise.all(matches.map((code, i) => this.result(step, id, code, pairs[i]!, rules.maxRounds * rules.deadlineMinutes)));
      const next = advance(pairs, winners);
      if (next.champion !== null) {
        const champion = next.champion;
        await step.do("publish champion", async () => {
          await this.env.DB.prepare(SQL.champion).bind(id, champion).run();
        });
        return { champion };
      }
      pairs = next.games;
      await step.sleep(`break after ${stage}`, "5 seconds");
    }
    // #endregion
  }

  // #region snippet:workflow-result
  private async result(step: WorkflowStep, id: string, code: string, pair: Pair, minutes: number) {
    // An event only wakes us. The saved board decides who advances, even after a lost event.
    const read = () => this.env.MATCH.getByName(code).duelResult(id);
    const finished = await step.do(`check ${code}`, async () => await read());
    if (!finished) {
      try {
        await step.waitForEvent(`wait ${code}`, { type: `finished-${code}`, timeout: `${minutes + 15} minutes` });
      } catch {
        // At the time limit, check the object directly in case the notification failed.
      }
    }
    return step.do(`result ${code}`, async () => {
      const { winner, draw } = decide(pair, finished ?? await read());
      await this.env.DB.prepare(SQL.advance).bind(code, winner, Number(draw)).run();
      return winner;
    });
  }
  // #endregion
}

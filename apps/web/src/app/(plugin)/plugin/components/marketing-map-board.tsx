import type { Dictionary } from "../../../../lib/plugin/i18n/dictionary";
import type {
  MarketingMapGraphPayload,
  MarketingMapIntentNode,
  MarketingMapPersonaNode,
  MarketingMapScenarioNode,
  SiteIntentRecordPayload,
  SiteIntentRunPayload,
} from "../../../../lib/plugin/types";

/**
 * The Marketing Map board (Deliverable 2): the three-column layout —
 * User Persona / Use Scenario / Search Intent — with cards connected
 * left-to-right, per the tryaivisible /marketing reference. Presentational:
 * takes the parsed graph and the dictionary slice.
 *
 * Narrow embedded views fall back to horizontal scroll (`.mm-board`
 * min-widths in globals.css) — the same graceful-degradation choice the
 * dashboard's Marketing Graph panels make.
 */

type MarketingMapCopy = Dictionary["marketingMap"];

function FieldRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="mm-field" data-field={label}>
      <span className="mm-field-label">{label}</span>
      <span className="mm-field-value">{value}</span>
    </div>
  );
}

function Card({
  kind,
  title,
  subtitle,
  children,
}: {
  kind: "persona" | "scenario" | "intent";
  title: string;
  subtitle: string;
  children?: React.ReactNode;
}) {
  return (
    <div className={`mm-card mm-card-${kind}`}>
      <div className="mm-card-head">
        <strong className="mm-card-title">{title}</strong>
        <span className="mm-card-kind">{subtitle}</span>
      </div>
      {children}
    </div>
  );
}

function PersonaCard({ persona, t }: { persona: MarketingMapPersonaNode; t: MarketingMapCopy }) {
  return (
    <Card kind="persona" title={persona.name} subtitle={t.columns.persona}>
      <FieldRow label={t.personaFields.coreRole} value={persona.core_role} />
      {persona.anxiety !== undefined ? <FieldRow label={t.personaFields.anxiety} value={persona.anxiety} /> : null}
      {persona.primary_focus !== undefined ? (
        <FieldRow label={t.personaFields.primaryFocus} value={persona.primary_focus} />
      ) : null}
      {persona.cognition_level !== undefined ? (
        <FieldRow label={t.personaFields.cognitionLevel} value={persona.cognition_level} />
      ) : null}
      {persona.price_sensitivity !== undefined ? (
        <FieldRow label={t.personaFields.priceSensitivity} value={persona.price_sensitivity} />
      ) : null}
    </Card>
  );
}

function ScenarioCard({ scenario, t }: { scenario: MarketingMapScenarioNode; t: MarketingMapCopy }) {
  return (
    <Card kind="scenario" title={scenario.name} subtitle={t.columns.scenario}>
      {scenario.key_constraint !== undefined ? (
        <FieldRow label={t.scenarioFields.keyConstraint} value={scenario.key_constraint} />
      ) : null}
      {scenario.decision_window !== undefined ? (
        <FieldRow label={t.scenarioFields.decisionWindow} value={scenario.decision_window} />
      ) : null}
      {scenario.use_environment !== undefined ? (
        <FieldRow label={t.scenarioFields.useEnvironment} value={scenario.use_environment} />
      ) : null}
      {scenario.trigger_situation !== undefined ? (
        <FieldRow label={t.scenarioFields.triggerSituation} value={scenario.trigger_situation} />
      ) : null}
    </Card>
  );
}

function IntentCard({
  intent,
  record,
  t,
  st,
}: {
  intent: MarketingMapIntentNode;
  /** This intent's match record from the run — undefined when no run exists or the run predates the intent. */
  record?: SiteIntentRecordPayload;
  t: MarketingMapCopy;
  st: Dictionary["siteIntent"];
}) {
  return (
    <Card kind="intent" title={intent.name} subtitle={t.columns.intent}>
      <FieldRow label={t.intentFields.coreNeed} value={intent.core_need} />
      {intent.intent_type !== undefined ? (
        <FieldRow label={t.intentFields.intentType} value={intent.intent_type} />
      ) : null}
      {intent.purchase_intent !== undefined ? (
        <FieldRow label={t.intentFields.purchaseIntent} value={intent.purchase_intent} />
      ) : null}
      {intent.implicit_comparison !== undefined ? (
        <FieldRow label={t.intentFields.implicitComparison} value={intent.implicit_comparison} />
      ) : null}
      {intent.expected_answer_format !== undefined ? (
        <FieldRow label={t.intentFields.expectedAnswerFormat} value={intent.expected_answer_format} />
      ) : null}
      {record ? (
        <div className="mm-intent-matches" data-testid={`intent-matches-${record.intent_id}`}>
          {record.status === "matched" && record.matches.length > 0 ? (
            <div className="mm-matches">
              <div className="mm-matches-head">{st.matchedPages}</div>
              {record.matches.map((match) => (
                <div key={match.url} className="mm-match">
                  <a className="mm-match-page" href={match.url}>
                    #{match.rank} {match.title ?? match.url}
                  </a>
                  <span className="mm-match-score">
                    {st.scoreLabel} {match.score.toFixed(2)}
                  </span>
                  <div className="mm-match-rationale">
                    <div className="mm-match-rationale-title">{st.rationaleTitle}</div>
                    <div>
                      <strong>{st.productAlignment}</strong> {match.rationale.product_alignment}
                    </div>
                    <div>
                      <strong>{st.personaFit}</strong> {match.rationale.persona_fit}
                    </div>
                    <div>
                      <strong>{st.scenarioFit}</strong> {match.rationale.scenario_fit}
                    </div>
                    {match.evidence.map((item) => (
                      <div key={`${item.kind}:${item.detail}`} className="mm-match-evidence">
                        {item.kind}: {item.detail}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="mm-unmatched" data-testid={`intent-unmatched-${record.intent_id}`}>
              <span className="mm-unmatched-badge">{st.unmatchedBadge}</span>
            </div>
          )}
        </div>
      ) : null}
    </Card>
  );
}

/**
 * Groups the flat graph into per-persona card stacks — the board renders
 * persona → their scenarios → each scenario's intents, so connected cards
 * line up left-to-right. Personas without scenarios still render (the map
 * must not hide a modeled persona).
 */
export interface PersonaStack {
  persona: MarketingMapPersonaNode;
  scenarios: {
    scenario: MarketingMapScenarioNode;
    intents: MarketingMapIntentNode[];
  }[];
}

export function groupPersonaStacks(graph: MarketingMapGraphPayload): PersonaStack[] {
  return graph.personas.map((persona) => ({
    persona,
    scenarios: graph.scenarios
      .filter((scenario) => scenario.persona_id === persona.persona_id)
      .map((scenario) => ({
        scenario,
        intents: graph.intents.filter((intent) => intent.scenario_id === scenario.scenario_id),
      })),
  }));
}

export function MarketingMapBoard({
  graph,
  siteIntent,
  t,
  st,
}: {
  graph: MarketingMapGraphPayload;
  /** The shop's intent↔page match run, null when none — cards then render without a matches block. */
  siteIntent: SiteIntentRunPayload | null;
  t: MarketingMapCopy;
  st: Dictionary["siteIntent"];
}) {
  const recordsById = new Map(siteIntent?.intents.map((record) => [record.intent_id, record]));
  const stacks = groupPersonaStacks(graph);
  return (
    <div className="mm-board" data-testid="marketing-map-board" data-map-version={graph.map_version}>
      <div className="mm-column" data-testid="mm-column-persona">
        <h3 className="mm-column-head">{t.columns.persona}</h3>
        {stacks.map((stack) => (
          <PersonaCard key={stack.persona.persona_id} persona={stack.persona} t={t} />
        ))}
      </div>
      <div className="mm-column" data-testid="mm-column-scenario">
        <h3 className="mm-column-head">{t.columns.scenario}</h3>
        {stacks.flatMap((stack) =>
          stack.scenarios.map((entry) => (
            <ScenarioCard key={entry.scenario.scenario_id} scenario={entry.scenario} t={t} />
          )),
        )}
      </div>
      <div className="mm-column" data-testid="mm-column-intent">
        <h3 className="mm-column-head">{t.columns.intent}</h3>
        {stacks.flatMap((stack) =>
          stack.scenarios.flatMap((entry) =>
            entry.intents.map((intent) => (
              <IntentCard key={intent.intent_id} intent={intent} record={recordsById.get(intent.intent_id)} t={t} st={st} />
            )),
          ),
        )}
      </div>
    </div>
  );
}

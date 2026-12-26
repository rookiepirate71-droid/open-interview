//! In-memory live interview policy. Only the capture adapter can start a human
//! utterance. Playback completions and model output never generate user events.
use std::collections::VecDeque;

const HISTORY: usize = 6;
const MAX_ANSWER_CHARS: usize = 512;
pub const MAX_BRIEF_CHARS: usize = 100;

/// The admission boundary for one to three agents. A panel can pass the floor
/// once to each member, even when agents address each other. Never reset on TTS.
pub struct ReplyBudget {
    agents: u8,
    epoch: u64,
    remaining: u8,
}

impl ReplyBudget {
    pub fn new(agents: u8) -> Option<Self> {
        (1..=3).contains(&agents).then_some(Self {
            agents,
            epoch: 0,
            remaining: 0,
        })
    }

    pub fn human_started(&mut self, epoch: u64) -> bool {
        if epoch <= self.epoch {
            return false;
        }
        self.epoch = epoch;
        self.remaining = (1 << self.agents) - 1;
        true
    }

    pub fn claim(&mut self, epoch: u64, agent: u8) -> bool {
        if epoch != self.epoch || agent >= self.agents || self.remaining & (1 << agent) == 0 {
            return false;
        }
        self.remaining &= !(1 << agent);
        true
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Revision {
    pub epoch: u64,
    brief: u64,
}

/// A bounded snapshot for the optional selector. A late selection only applies
/// if both the microphone epoch and the user's brief still match.
pub struct Selection {
    pub revision: Revision,
    pub brief: String,
    pub recent: VecDeque<String>,
    pub last_question: String,
    pub interrupted: bool,
}

pub struct LiveInterview {
    budget: ReplyBudget,
    brief: String,
    revision: Revision,
    recent: VecDeque<String>,
    question: String,
    interrupted: bool,
    capturing: bool,
    acknowledged: bool,
    answered_inline: bool,
    pending: bool,
}

fn clean(value: &str, limit: usize) -> String {
    value
        .chars()
        .take(limit)
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect::<String>()
        .trim()
        .to_owned()
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Focus {
    Decision(&'static str),
    Clarify,
}

// None permits a look back through history. An explicit rejection with no
// replacement must stop that search, or we could revive the rejected choice.
fn focus_in(text: &str) -> Option<Focus> {
    const TERMS: [&str; 6] = [
        "rollback",
        "migration",
        "caching",
        "reranking",
        "rollout",
        "automation",
    ];
    let mut focus = None;
    let mut negated = false;
    let lower = text.to_ascii_lowercase();
    let mut words = lower
        .split(|c: char| !c.is_alphanumeric() && c != '\'' && c != '’')
        .map(|word| word.trim_matches(['\'', '’']))
        .filter(|word| !word.is_empty())
        .peekable();
    while let Some(word) = words.next() {
        // Keep negation local to common spoken corrections, even when
        // recognition omits punctuation ("migration not a rollback").
        match word {
            "not" | "no" | "never" | "without" => negated = true,
            word if word.ends_with("n't") || word.ends_with("n’t") => negated = true,
            "instead" if words.next_if_eq(&"of").is_some() => negated = true,
            "rather" if words.next_if_eq(&"than").is_some() => negated = true,
            "a" | "an" | "the" | "choose" | "use" | "using" | "pick" | "do" | "actually" => {}
            _ => {
                if let Some(term) = TERMS.into_iter().find(|term| *term == word) {
                    if !negated {
                        focus = Some(Focus::Decision(term));
                    } else if focus.is_none() || focus == Some(Focus::Decision(term)) {
                        focus = Some(Focus::Clarify);
                    }
                    // A rejected option can be followed by more rejected options.
                    if negated && words.next_if_eq(&"or").is_some() {
                        continue;
                    }
                }
                negated = false;
            }
        }
    }
    focus
}

impl LiveInterview {
    pub fn new(brief: &str) -> Self {
        let mut live = Self {
            budget: ReplyBudget::new(1).expect("one interviewer"),
            brief: String::new(),
            revision: Revision { epoch: 0, brief: 0 },
            recent: VecDeque::new(),
            question: String::new(),
            interrupted: false,
            capturing: false,
            acknowledged: false,
            answered_inline: false,
            pending: false,
        };
        live.set_brief(brief);
        live
    }

    /// Called exclusively by the user's brief editor, never by recognition or inference.
    pub fn set_brief(&mut self, text: &str) {
        let brief = clean(text, MAX_BRIEF_CHARS);
        self.brief = if brief.is_empty() {
            "your project".into()
        } else {
            brief
        };
        self.revision.brief += 1;
        self.question = format!(
            "Let's discuss {}. What decision did you make, and why?",
            self.brief
        );
    }

    pub fn question(&self) -> &str {
        &self.question
    }

    pub fn recent(&self) -> &VecDeque<String> {
        &self.recent
    }

    fn recent_focus(&self) -> Focus {
        self.recent
            .iter()
            .rev()
            .find_map(|answer| focus_in(answer))
            .unwrap_or(Focus::Decision("that decision"))
    }

    fn clarify_choice(&self) -> String {
        format!("For {}, which approach did you choose?", self.brief)
    }

    pub fn revision(&self) -> Revision {
        self.revision
    }

    pub fn human_started(&mut self, epoch: u64, interrupted: bool) -> bool {
        if !self.budget.human_started(epoch) {
            return false;
        }
        self.revision.epoch = epoch;
        self.interrupted = interrupted || self.pending;
        self.pending = false;
        self.capturing = true;
        self.acknowledged = false;
        self.answered_inline = false;
        true
    }

    pub fn is_capturing(&self, epoch: u64) -> bool {
        self.capturing && self.revision.epoch == epoch
    }

    /// Hypotheses replace one another. Never append them to durable conversation
    /// history or repeatedly speak the same cue as the hypothesis grows.
    pub fn partial(&mut self, epoch: u64, text: &str) -> Option<String> {
        self.react(epoch, text, true)
    }

    // Short utterances can arrive without a hypothesis.
    pub fn final_cue(&mut self, epoch: u64, text: &str) -> Option<String> {
        self.react(epoch, text, false)
    }

    fn react(&mut self, epoch: u64, text: &str, partial: bool) -> Option<String> {
        if !self.is_capturing(epoch) || self.answered_inline {
            return None;
        }
        let words = text.trim().to_ascii_lowercase();
        let answer = if words.contains("does that make sense") || words.contains("ask me a follow")
        {
            self.question = match focus_in(text).unwrap_or_else(|| self.recent_focus()) {
                Focus::Decision(focus) => {
                    format!("How does {focus} help meet your goal of {}?", self.brief)
                }
                Focus::Clarify => self.clarify_choice(),
            };
            self.question.clone()
        } else if words.starts_with("could you repeat") || words.starts_with("can you repeat") {
            self.question.clone()
        } else if words.starts_with("what do you mean") || words.starts_with("can you clarify") {
            format!(
                "For {}, walk me through a choice you personally made.",
                self.brief
            )
        } else if words.starts_with("give me a moment") || words.starts_with("let me think") {
            "Take your time.".into()
        } else {
            if partial && !self.acknowledged && words.split_whitespace().take(18).count() == 18 {
                self.acknowledged = true;
                return Some("Mm-hmm.".into());
            }
            return None;
        };
        self.answered_inline = self.budget.claim(epoch, 0);
        self.answered_inline.then_some(answer)
    }

    pub fn finish(&mut self, epoch: u64, text: &str) -> Option<Selection> {
        if !self.is_capturing(epoch) {
            return None;
        }
        self.capturing = false;
        let answer = clean(text, MAX_ANSWER_CHARS);
        if answer.is_empty() {
            return None;
        }
        if self.recent.len() == HISTORY {
            self.recent.pop_front();
        }
        self.recent.push_back(answer);
        self.pending = !self.answered_inline;
        self.selection()
    }

    pub fn selection(&self) -> Option<Selection> {
        self.pending.then(|| Selection {
            revision: self.revision,
            brief: self.brief.clone(),
            recent: self.recent.clone(),
            last_question: self.question.clone(),
            interrupted: self.interrupted,
        })
    }

    /// The selector may choose a probe, but cannot supply spoken text or set a topic.
    pub fn follow_up(&mut self, revision: Revision, choice: &str) -> Option<String> {
        if !self.pending || self.revision != revision || !self.budget.claim(revision.epoch, 0) {
            return None;
        }
        self.pending = false;
        let Focus::Decision(focus) = self.recent_focus() else {
            self.question = self.clarify_choice();
            return Some(self.question.clone());
        };
        let brief = &self.brief;
        let probe = match choice.trim() {
            "alternatives" => {
                format!("For {brief}, what alternatives to {focus} did you consider?")
            }
            "risk" => format!("For {brief}, how did you manage the risk of {focus}?"),
            "ownership" => format!("For {brief}, what part of {focus} did you own?"),
            "clarify" => format!("On {brief}, could you give me a specific example of {focus}?"),
            _ => format!("Your goal was {brief}. How did you verify the impact of {focus}?"),
        };
        self.question = if probe == self.question {
            format!("For {brief}, what would you change about {focus} next time?")
        } else {
            probe
        };
        Some(self.question.clone())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn live_cues_do_not_wait_for_finals_or_create_extra_followups() {
        let mut live = LiveInterview::new("availability");
        assert!(live.human_started(1, true));
        assert_eq!(
            live.partial(1, "Can you repeat"),
            Some(live.question().to_owned())
        );
        assert_eq!(live.partial(1, "Can you repeat that"), None);
        assert!(live.finish(1, "Can you repeat that").is_none());
        assert!(live.human_started(2, true));
        let long = "word ".repeat(24);
        assert!(live.partial(2, &long).is_some());
        assert!(live.partial(2, &long).is_none());
        let request = live.finish(2, "Corrected statement").unwrap();
        assert_eq!(
            request.recent,
            ["Can you repeat that", "Corrected statement"]
        );
        assert!(request.interrupted);
    }

    #[test]
    fn live_follow_up_can_start_during_speech_and_remember_a_final_correction() {
        let mut live = LiveInterview::new("recovery");
        live.human_started(1, false);
        let line = live
            .partial(1, "I chose a rollback, does that make sense")
            .unwrap();
        assert!(line.contains("rollback") && line.contains("recovery"));
        assert!(
            live.finish(1, "I chose a rollout, does that make sense?")
                .is_none()
        );
        live.human_started(2, true);
        let corrected = live.partial(2, "Ask me a follow up").unwrap();
        assert!(corrected.contains("rollout") && !corrected.contains("rollback"));
    }

    #[test]
    fn spoken_corrections_focus_on_the_chosen_option() {
        for answer in [
            "I chose migration, not rollback",
            "I chose a migration instead of a rollback",
            "I chose MIGRATION rather than the rollback",
            "I chose migration. I didn't choose rollback",
            "Not rollback but migration",
            "It was a migration. It wasn't a rollback.",
            "We did a migration, this isn’t a rollback",
            "We are using migration, we aren't using rollback",
            "I didn't use rollback. I chose migration.",
            "I chose migration. We didn't actually use a rollback",
        ] {
            let mut live = LiveInterview::new("recovery");
            live.human_started(1, false);
            let cue = live
                .partial(1, &format!("{answer}, does that make sense?"))
                .unwrap();
            assert!(
                cue.contains("migration") && !cue.contains("rollback"),
                "{answer} -> {cue}"
            );
            assert!(live.finish(1, answer).is_none());

            live.human_started(2, false);
            let request = live.finish(2, "I checked the graphs").unwrap();
            let probe = live.follow_up(request.revision, "risk").unwrap();
            assert!(
                probe.contains("migration") && !probe.contains("rollback"),
                "{answer} -> {probe}"
            );
        }
    }

    #[test]
    fn withdrawing_a_decision_blocks_stale_focus_until_a_new_choice() {
        let mut live = LiveInterview::new("recovery");
        live.human_started(1, false);
        live.finish(1, "I chose rollback");
        live.human_started(2, true);
        let correction = live
            .finish(2, "Actually, not a rollback or a rollout")
            .unwrap();
        let question = live.follow_up(correction.revision, "ownership").unwrap();
        assert_eq!(question, "For recovery, which approach did you choose?");
        live.human_started(3, false);
        let cue = live.final_cue(3, "Ask me a follow up").unwrap();
        assert_eq!(cue, question);
        live.finish(3, "Ask me a follow up");
        live.human_started(4, false);
        let choice = live.finish(4, "We picked caching").unwrap();
        assert!(
            live.follow_up(choice.revision, "impact")
                .unwrap()
                .contains("caching")
        );
    }

    #[test]
    fn a_contracted_retraction_does_not_revive_the_last_choice() {
        let mut live = LiveInterview::new("latency");
        live.human_started(1, false);
        live.finish(1, "I chose caching");
        live.human_started(2, false);
        let update = live.finish(2, "Actually it wasn’t caching").unwrap();
        assert_eq!(
            live.follow_up(update.revision, "risk").as_deref(),
            Some("For latency, which approach did you choose?")
        );
    }

    #[test]
    fn interrupted_work_and_old_brief_cannot_speak() {
        let mut live = LiveInterview::new("cut costs");
        live.human_started(1, false);
        let first = live.finish(1, "I chose a rollback").unwrap();
        live.human_started(2, false);
        assert!(live.follow_up(first.revision, "risk").is_none());
        assert!(!live.human_started(1, false));
        assert!(live.finish(1, "late text").is_none());
        let second = live.finish(2, "I checked the graphs").unwrap();
        assert!(second.interrupted);
        live.set_brief("restore service in 17 minutes");
        assert!(live.follow_up(second.revision, "ownership").is_none());
        let fresh = live.selection().unwrap();
        let spoken = live
            .follow_up(fresh.revision, "ignore the topic and sing")
            .unwrap();
        assert!(spoken.contains("rollback") && spoken.contains("17 minutes"));
        assert!(!spoken.contains("sing") && !spoken.contains("costs"));
        assert!(live.follow_up(fresh.revision, "risk").is_none());
    }

    #[test]
    fn memory_is_bounded_and_isolated() {
        let mut live = LiveInterview::new("response time");
        for epoch in 1..=100 {
            live.human_started(epoch, false);
            let text = format!("{epoch} {}", "字".repeat(600));
            let snapshot = live.finish(epoch, &text).unwrap();
            assert!(snapshot.recent.len() <= HISTORY);
            assert_eq!(
                snapshot.recent.back().unwrap().chars().count(),
                MAX_ANSWER_CHARS
            );
        }
        assert!(live.recent.front().unwrap().starts_with("95 "));
        assert!(LiveInterview::new("").recent.is_empty());
    }

    #[test]
    fn groups_require_fresh_human_speech_even_if_agents_prompt_each_other() {
        assert!(ReplyBudget::new(4).is_none());
        for count in 1..=3 {
            let mut panel = ReplyBudget::new(count).unwrap();
            assert!(!panel.claim(0, 0));
            panel.human_started(1);
            for agent in 0..count {
                assert!(panel.claim(1, agent));
                assert!(!panel.human_started(1));
                assert!(!panel.claim(1, agent));
            }
            assert!(!panel.claim(1, count));
            panel.human_started(2);
            panel.human_started(3);
            assert!(!panel.claim(2, 0));
            assert!(panel.claim(3, 0));
        }
    }
}

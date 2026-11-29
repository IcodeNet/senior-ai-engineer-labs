// A labelled Northbank evaluation set. You do not need to change this file.
//
// Each item has a question, graded relevance labels by FAQ slug (3 the answer, 2 relevant, 1 partly, 0 judged not
// relevant), the intent group it belongs to (paraphrases of one need share a group), where the question came from, and
// whether the knowledge base should be able to answer it. The set is synthetic.

export type Origin = "support-log" | "author" | "synthetic";

export interface LabelledItem {
  id: string;
  question: string;
  /** Intent group: every paraphrase of the same need shares one group, so a split keeps them together. */
  group: string;
  origin: Origin;
  /** false for questions the corpus cannot answer; their labels are empty and the right behaviour is to abstain. */
  answerable: boolean;
  grades: Record<string, number>;
}

export const NORTHBANK_SET: LabelledItem[] = [
  { id: "e01", question: "What number do I call to report a stolen card?", group: "card-stolen", origin: "support-log", answerable: true, grades: { "card-lost-or-stolen": 3 } },
  { id: "e02", question: "Someone took my debit card, who do I ring?", group: "card-stolen", origin: "support-log", answerable: true, grades: { "card-lost-or-stolen": 3 } },
  { id: "e03", question: "How do I freeze my card in the app?", group: "card-freeze", origin: "author", answerable: true, grades: { "card-lost-or-stolen": 3 } },
  { id: "e04", question: "Am I charged if a payment would take me over my overdraft limit?", group: "overdraft-unarranged", origin: "support-log", answerable: true, grades: { "overdraft-fees": 3 } },
  { id: "e05", question: "What is the overdraft interest rate?", group: "overdraft-rate", origin: "support-log", answerable: true, grades: { "overdraft-fees": 3 } },
  { id: "e06", question: "How much interest do I pay on an arranged overdraft?", group: "overdraft-rate", origin: "author", answerable: true, grades: { "overdraft-fees": 3 } },
  { id: "e07", question: "Is a euro transfer to Spain free?", group: "payments-sepa", origin: "support-log", answerable: true, grades: { "international-payments": 3 } },
  { id: "e08", question: "What does it cost to send dollars to the US?", group: "payments-fx", origin: "support-log", answerable: true, grades: { "international-payments": 3 } },
  { id: "e09", question: "How much can I put into ISAs this tax year?", group: "isa-allowance", origin: "support-log", answerable: true, grades: { "isa-allowance": 3 } },
  { id: "e10", question: "Do ISA transfers count towards my allowance?", group: "isa-transfer", origin: "author", answerable: true, grades: { "isa-allowance": 3 } },
  { id: "e11", question: "Can I pay off my mortgage early without a penalty?", group: "mortgage-overpay", origin: "support-log", answerable: true, grades: { "mortgage-overpayments": 3, "chargeback-disputes": 0 } },
  { id: "e12", question: "How much can I overpay on my mortgage each year?", group: "mortgage-overpay", origin: "synthetic", answerable: true, grades: { "mortgage-overpayments": 3 } },
  { id: "e13", question: "A shop won't refund me, what can I do?", group: "disputes", origin: "support-log", answerable: true, grades: { "chargeback-disputes": 3 } },
  { id: "e14", question: "How long do I have to dispute a card payment?", group: "disputes-window", origin: "author", answerable: true, grades: { "chargeback-disputes": 3 } },
  { id: "e15", question: "Can I get money back for an order that never arrived?", group: "disputes", origin: "synthetic", answerable: true, grades: { "chargeback-disputes": 3, "card-lost-or-stolen": 1 } },
  { id: "e16", question: "What are the fees for sending money abroad?", group: "payments-fx", origin: "author", answerable: true, grades: { "international-payments": 3, "overdraft-fees": 0 } },
  { id: "e17", question: "Can I open a joint account online?", group: "joint-account", origin: "support-log", answerable: false, grades: {} },
  { id: "e18", question: "What will the Easy Saver rate be next year?", group: "savings-future", origin: "support-log", answerable: false, grades: {} },
];

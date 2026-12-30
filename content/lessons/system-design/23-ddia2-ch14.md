---
id: sd-ddia2-ch14
track: system-design
module: DDIA (2nd ed.)
kind: ddia
order: 23
title: DDIA Ch 14: Doing the Right Thing
summary: The ethics of data systems: automated decisions, bias, surveillance, consent, breaches and unintended consequences, and what engineers can do about them.
---

## Chapter in one paragraph

The last chapter steps back from architecture and asks what the systems are for and who they affect. Data can help people, but it can also cause harm. It can drive automated decisions about loans, jobs or insurance that people cannot see or appeal. It can learn and amplify discrimination from historical data. It can make constant tracking feel normal and expose intimate details. Breaches happen, and well-meant uses of data can have side effects nobody planned for. Training AI on huge scraped datasets carries the bias and cruelty in that data into the model. The chapter argues that engineers share responsibility for these outcomes and should work toward systems that treat people with humanity and respect. It also recaps the whole book, chapter by chapter.

## Key ideas

**Every system has consequences beyond its purpose.** A system built "to make money" or "to reduce fraud" also decides who gets service, who gets flagged and who gets watched. Engineers make choices, such as which data to collect, what to log and how long to keep it, that shape those outcomes.

**Automated decisions.** Scoring systems (credit, fraud, hiring, insurance, content moderation) can lock people out based on correlations, with no explanation and no appeal. Things to look for:
- *Accountability*: who answers when the model is wrong?
- *Explainability*: can you tell a user why they were declined?
- *Recourse*: is there a human appeal path?
- *Feedback loops*: a declined applicant cannot build the history that would get them approved, so the prediction comes true because of the decision.

**Bias and discrimination.** Models trained on historical decisions learn the bias in them. Removing a protected attribute does not help when proxies (pincode, name, device type, school) carry the same signal. Large AI training sets scraped from the web contain the world's prejudice along with its knowledge, and expecting a model to reproduce only the good parts is wishful thinking.

**Surveillance.** Try replacing "data" with "surveillance" in a product description ("we use surveillance to improve your experience") and see how it reads. Location trails, contact graphs, purchase histories and app usage, collected by default and kept forever, add up to tracking that people would refuse if asked directly.

**Consent and choice.** Clicking "I agree" on a policy nobody reads is not meaningful consent, especially when the service is effectively required (payments, ride-hailing, government services). Users cannot judge what will be inferred from their data later.

**Privacy is about control.** Privacy is not secrecy. It means the person decides what to reveal, and to whom. Collecting data moves that decision from the user to the company.

**Data as a liability.** Every stored record is a breach waiting to happen, a target for subpoenas, and a temptation for future misuse after a change of management, acquisition or government. Data minimisation, short retention and deletion reduce risk as well as cost.

**Unintended consequences.** A well-intended feature (sharing workouts, recommending contacts, public leaderboards) can reveal military bases, stalk victims or out someone. Think about how a feature could be misused before shipping it.

**Regulation is a floor, not a ceiling.** GDPR and, for India, the Digital Personal Data Protection Act 2023, plus RBI's data localisation and card-storage rules, set minimums. Purpose limitation, minimisation and rights to access and erasure are good engineering defaults anyway.

## What changed from the 1st edition

- In the 1st edition, "Doing the Right Thing" was the closing section of Chapter 12. The 2nd edition makes it a full chapter, which signals more weight.
- The framing now includes AI: the chapter opens by pointing at bias in large training datasets, which matters more now that models are trained on scraped data at massive scale.
- Breaches and unintended consequences of well-meant data use are named explicitly in the conclusion.
- The chapter ends with a recap of all 14 chapters, a useful revision list for the whole book.

## How it shows up in real systems

**Payments (Razorpay/Paytm-style).**
- Fraud and credit models decline real people. Log the reason codes, offer a review path, and monitor decline rates across segments (region, device, new vs returning users) for skew.
- RBI rules forbid merchants and gateways from storing card numbers, so tokenise. Store the minimum KYC data, encrypt it, restrict access and audit reads.

**Ride-hailing (Uber-style).**
- Location history is extremely sensitive. Keep precise traces only as long as trips, safety and disputes need them, then coarsen or delete. Internal "god view" tools that let staff track anyone have caused real scandals. Use access controls, audit logs and need-to-know access.
- Surge pricing and driver deactivation are automated decisions that affect livelihoods. They need explanations and appeals.

**Data platforms (S3, Spark, Kafka).**
- Set retention on Kafka topics and S3 lifecycle rules. "Keep forever" should be a decision someone made, not the default.
- Classify PII columns and mask them in analytics tables. Make deletion requests work across derived data too. Event logs and compaction make this hard: a deleted user may survive in an old topic or snapshot. Crypto-shredding (encrypt per user, delete the key) is one practical approach.

**MongoDB/Postgres/Redis.** Use field-level encryption for sensitive fields, TTL indexes for data that should expire, and do not put PII in cache keys or logs.

```ts
// Keep raw location pings for 30 days only.
await db.collection('driver_pings').createIndex({ recordedAt: 1 }, { expireAfterSeconds: 30 * 24 * 3600 });

// Never log raw PII.
const redact = (phone: string) => phone.replace(/\d(?=\d{4})/g, '*');
logger.info({ userId, phone: redact(phone) }, 'otp sent');
```

**AI features (including the chat in this app).** Do not send more user data to an AI provider than the feature needs. Know the provider's retention policy, and keep the API key on the server.

## Interview angles

Ethics rarely appears as its own round, but it shows up inside system design and behavioural rounds:

- **Privacy in design.** When designing a ride-hailing, payments or notification system, volunteer data classification, retention, encryption, access audit and deletion. Interviewers at Amazon, Google and fintechs notice.
- **"Users want to delete their account."** A strong answer covers the primary DB, caches, search, the warehouse, backups and event logs, plus crypto-shredding or tombstones and the regulatory timeline.
- **ML or fraud decisions.** Mention monitoring for skew across segments, explainable reason codes, human review and feedback loops.
- **Behavioural: "Tell me about a time you pushed back."** A real example of reducing data collection, adding an audit log or fixing a dark pattern shows judgement and ownership.
- **Trade-offs.** Show you can weigh business value against user harm, and suggest an alternative (aggregate data instead of raw, opt-in instead of opt-out) instead of only refusing.

## Questions to check yourself

1. Why does removing a "gender" or "religion" column not make a model fair?
Answer: Other features such as pincode, name or purchase patterns act as proxies and carry the same signal.

2. What is a feedback loop in automated decision-making? Give an example.
Answer: The decision changes the data that later justifies it. A declined borrower cannot build credit history, so future models keep declining similar people.

3. Why is stored data a liability as well as an asset?
Answer: It can be breached, demanded by authorities or misused later by new owners or staff, and the risk grows with volume and retention.

4. What is crypto-shredding and why is it useful with event logs?
Answer: Encrypt each user's data with a per-user key and delete the key to erase them. It works even when the ciphertext remains in immutable logs and backups.

5. Name four places a user's data can remain after you delete their main DB record.
Answer: Caches, search indexes, the analytics warehouse, Kafka topics, backups, logs and ML training sets. Any four.

6. What does meaningful consent require that a long privacy policy does not provide?
Answer: An understandable explanation of what is collected and inferred, a real choice without losing an essential service, and the ability to withdraw.

7. How would you reduce privacy risk in a driver location pipeline without breaking the product?
Answer: Short retention for precise pings, coarsening older data, role-based access with audit logs, and aggregation for analytics.

8. How does the opening point about AI training data apply to an engineer building an ML pipeline?
Answer: Bias in the source data flows into the model, so the dataset needs curation, documentation and evaluation for harmful output. It cannot be assumed to be neutral.

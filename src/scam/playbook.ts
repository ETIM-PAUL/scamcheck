// How common scams unfold, step by step. Matching a message to a step tells someone what is
// likely to be asked of them next. Every word shown to people is written here, never taken from a message.
import type { Index } from "../family/similar.js";

type Step = {
  // What the scammer does, worded to follow "they".
  does: string;
  // Messages typical of this step. Made up, and stored in the index for matching.
  like: string[];
};
export type Playbook = { id: string; name: string; steps: Step[] };
export type Place = { playbook: string; step: number };

const NAMESPACE = "playbooks";
// Cosine similarity at which a message counts as belonging to a step. Chosen with evaluate-playbooks:
// genuine messages can reach 0.47, which is why a step is only shown when something looked risky.
export const FITS = 0.45;

export const PLAYBOOKS: Playbook[] = [
  {
    id: "job_fee", name: "fake job scam", steps: [
      { does: "offer you a job you did not apply for, or with no interview", like: [
        "Congratulations! You have been shortlisted for a position at our company. No interview is needed.",
        "Hello, I am an HR manager. Your CV was selected for a remote job paying 300,000 naira monthly. Are you interested?",
        "Urgent recruitment at an oil company. No experience required, very good salary. Reply YES to apply."] },
      { does: "ask for a fee for registration, training or a medical test", like: [
        "To process your employment letter, pay a registration fee of 5,000 naira to this account.",
        "You must buy the training kit for 15,000 before you can resume work.",
        "Pay 20,000 for your medical test and uniform. It will be refunded with your first salary."] },
      { does: "ask for your BVN, card or ID details, saying it is for your salary", like: [
        "Send your BVN, card number and date of birth so we can set up your salary payment.",
        "For payroll we need a photo of your ATM card and your NIN slip.",
        "HR needs the OTP sent to your phone to confirm your salary account."] },
      { does: "invent another fee, then stop replying", like: [
        "Your appointment letter is ready, but there is a final clearance fee of 30,000 before it can be released.",
        "The director needs a further payment for your work permit or you will lose the job.",
        "We received your payment but there is an outstanding balance for your staff ID card."] },
    ],
  },
  {
    id: "paid_tasks", name: "paid task scam", steps: [
      { does: "offer easy money for small online tasks", like: [
        "Earn 20,000 naira daily just by liking YouTube videos from your phone.",
        "Part-time online job: follow pages and rate hotels, and get paid for every task.",
        "We pay you to like and subscribe. No skills needed. Join our Telegram group to begin."] },
      { does: "pay you a small amount to win your trust", like: [
        "Well done, you finished your first three tasks. Your 1,500 naira has been sent to your account.",
        "Your commission has been paid. Join the VIP group for bigger tasks and bigger earnings.",
        "See how other members have withdrawn their profit today. You can move to the next level."] },
      { does: "ask for a deposit to unlock better tasks", like: [
        "Deposit 10,000 to unlock higher paying tasks and earn 30 percent commission.",
        "This is a prepaid task. Top up your account with 50,000 to continue and get your money back with profit.",
        "Your balance is negative. Recharge to complete the combination task set."] },
      { does: "block your withdrawal until you pay a tax or a bigger deposit", like: [
        "You cannot withdraw until you complete the last task. Deposit 200,000 to release your earnings.",
        "Your account is frozen because of a mistake in your task. Pay a penalty to unfreeze your money.",
        "Pay 20 percent tax on your earnings before the withdrawal can be approved."] },
    ],
  },
  {
    id: "bank_alert", name: "fake bank alert scam", steps: [
      { does: "frighten you with a problem on your account", like: [
        "Dear customer, your account has been restricted because of unusual activity.",
        "Your BVN will be deactivated today if you do not update it.",
        "You were debited 85,000 naira. If this was not you, act now to cancel the transaction."] },
      { does: "send you to a website that copies your bank", like: [
        "Click this link to verify your account and remove the restriction.",
        "Sign in here with your internet banking details to update your BVN.",
        "Enter your account number, card number and PIN on the page to reverse the debit."] },
      { does: "call or message for the one-time code your bank sends you", like: [
        "I am calling from your bank's fraud department. Read me the 6-digit code we just sent you.",
        "Please send the OTP you received so we can block the fraudulent transaction.",
        "Do not tell anyone else, but share the code with me so I can secure your account."] },
      { does: "empty the account, or tell you to move money to a \"safe\" one", like: [
        "Your account is under attack. Transfer your balance to this safe account until we fix it.",
        "We are moving your funds to a new secure account. Approve the transfer on your banking app.",
        "Increase your transfer limit now so the refund can go through."] },
    ],
  },
  {
    id: "parcel", name: "fake delivery scam", steps: [
      { does: "say a parcel for you is held or could not be delivered", like: [
        "Your parcel could not be delivered because the address is incomplete.",
        "A package in your name is being held at customs.",
        "DHL: we tried to deliver your shipment today but nobody was home."] },
      { does: "ask for a small delivery or customs fee", like: [
        "Pay 1,200 naira redelivery fee to release your parcel.",
        "A customs charge is due on your package. Pay with this link to receive it.",
        "Settle the small shipping fee today or your parcel will be returned."] },
      { does: "collect your card number, PIN and one-time code on the payment page", like: [
        "Enter your card number, expiry date, CVV and PIN to pay the delivery fee.",
        "Confirm your delivery payment with the OTP sent to your phone.",
        "Your card payment for the parcel failed. Enter your card details again."] },
      { does: "use your card for larger payments, or invent a bigger customs fine", like: [
        "Your package contains undeclared cash. Pay 250,000 for an anti-money laundering certificate.",
        "Customs officers will arrest you unless you pay the fine on your parcel now.",
        "One more insurance charge is needed before the courier can release your package."] },
    ],
  },
  {
    id: "romance", name: "romance scam", steps: [
      { does: "start a friendly chat as a stranger", like: [
        "Hello dear, I saw your profile and I would love to know you better.",
        "Hi, sorry, is this Amanda? Wrong number, but you seem like a nice person. What is your name?",
        "I am a US army doctor serving abroad. I am a widower looking for a serious relationship."] },
      { does: "grow close quickly and avoid meeting or video calls", like: [
        "I have never felt this way about anyone. You are the one God sent to me.",
        "My camera is broken so I cannot video call, but I love you and we will marry soon.",
        "Let us move to WhatsApp, and please keep our love private for now."] },
      { does: "have a sudden emergency, or a gift that needs a fee", like: [
        "My love, I had an accident and the hospital will not treat me until I pay. Please help me.",
        "I sent you a box with gold, a phone and money. The courier will call you to pay for clearance.",
        "My bank card is blocked while I am travelling. Please send me money for a ticket to come and see you."] },
      { does: "ask for more and more, and blame you if you say no", like: [
        "If you truly love me you will send the rest. I will pay you back as soon as I arrive.",
        "I need just one more payment for the visa, then we will be together forever.",
        "Please borrow from your family or take a loan. I have nobody else to turn to."] },
    ],
  },
  {
    id: "investment", name: "fake investment scam", steps: [
      { does: "promise guaranteed profit", like: [
        "Invest 50,000 and get 150,000 in 24 hours. Guaranteed, no risk.",
        "I made 2 million in one week with this trading platform. Let me introduce you to my account manager.",
        "Double your bitcoin with our expert traders. Returns are guaranteed every week."] },
      { does: "get you to make a small first deposit", like: [
        "Start with a small amount, just 20,000, and see your profit tomorrow.",
        "Send USDT to this wallet address to activate your trading account.",
        "Create an account on our platform and fund it to begin your investment plan."] },
      { does: "show you pretend profit and push you to put in more", like: [
        "Your investment has grown to 850,000 naira. Upgrade to the gold plan to earn more.",
        "Look at your dashboard, your profit is rising. Add more funds before the market closes.",
        "Invite your friends and top up today to get a 50 percent bonus on your trading balance."] },
      { does: "demand a tax or fee before you can withdraw, and never pay out", like: [
        "To withdraw your profit you must first pay a 15 percent tax to the company.",
        "Your withdrawal is pending. Pay the blockchain network fee to release your investment.",
        "Your trading account has been flagged. Deposit a security fee before you can cash out."] },
    ],
  },
  {
    id: "prize", name: "fake prize or grant scam", steps: [
      { does: "say you have won a prize or been chosen for a grant", like: [
        "Congratulations! Your number has won 1,000,000 naira in our anniversary promo.",
        "Federal government cash grant: every citizen gets 150,000 naira. Apply now.",
        "You have been selected to receive a free phone and 50GB of free data."] },
      { does: "ask for your details, or ask you to share the message with friends", like: [
        "Forward this to 10 friends on WhatsApp to claim your free data.",
        "Fill this form with your full name, account number and BVN to receive the grant.",
        "To claim your prize, send your name, address, bank name and account number."] },
      { does: "ask for a fee to release the money", like: [
        "Pay a 5,000 processing fee to release your prize money.",
        "Your grant has been approved. Pay the activation charge so that we can credit you.",
        "Buy a recharge card of 2,000 and send the PIN to claim your winnings."] },
      { does: "ask for your card PIN or one-time code, or invent one more fee", like: [
        "Send the OTP you just received so the grant can enter your account.",
        "Your prize is ready, but the lawyer's stamp fee of 25,000 must be paid first.",
        "Give us your ATM card number and PIN so we can pay your winnings directly."] },
    ],
  },
  {
    id: "seller", name: "fake seller scam", steps: [
      { does: "advertise something at a price that is too good", like: [
        "iPhone 15 for 150,000 naira, today only, limited stock.",
        "I am selling my car cheap because I am travelling out of the country.",
        "Clean two-bedroom apartment for rent in Lekki at a very low price."] },
      { does: "give a reason why you cannot see it first", like: [
        "I have travelled, so you cannot inspect the house now, but I can send you more pictures.",
        "We do not do cash on delivery. Payment comes first for all orders.",
        "Many people are asking for it. The next person to pay takes it."] },
      { does: "ask for a deposit or full payment by transfer", like: [
        "Pay a deposit now to reserve the car before you come for viewing.",
        "Transfer the full amount to this personal account and we will ship your order today.",
        "Pay one year's rent and the agent fee today to secure the apartment."] },
      { does: "invent a delivery problem that needs more money, then disappear", like: [
        "Your goods are on the way, but the driver needs 15,000 for police clearance.",
        "The waybill fee was not included. Send it now or your order will be cancelled.",
        "We sent the wrong item. Pay the difference and we will refund you after delivery."] },
    ],
  },
];

const byId = new Map(PLAYBOOKS.map((p) => [p.id, p]));

// Puts the example messages in the index. Run again whenever they change.
export async function seed(index: Index): Promise<number> {
  const examples = PLAYBOOKS.flatMap((p) => p.steps.flatMap((s, step) => s.like.map((text, n) => ({ id: `${p.id}:${step}:${n}`, text }))));
  for (let i = 0; i < examples.length; i += 40) {
    const some = examples.slice(i, i + 40);
    const vectors = await index.embed(some.map((e) => e.text));
    await index.save(some.map(({ id }, n) => ({ id, vector: vectors[n]! })), NAMESPACE);
  }
  return examples.length;
}

// The closest step among the matches, if any is close enough and still in the list above.
export function placeOf(matches: { id: string; score: number }[]): Place | null {
  for (const { id, score } of [...matches].sort((a, b) => b.score - a.score)) {
    const [playbook = "", step] = id.split(":");
    if (score >= FITS && byId.get(playbook)?.steps[Number(step)]) return { playbook, step: Number(step) };
  }
  return null;
}

export const locate = async (vector: number[], index: Index) => placeOf(await index.search(vector, NAMESPACE));

// `earlier` holds the steps this person's own recent messages reached.
export function formatNext({ playbook, step }: Place, earlier: Place[] = []): string {
  const { name, steps } = byId.get(playbook)!;
  const before = earlier.filter((e) => e.playbook === playbook && e.step < step).map((e) => e.step);
  const seen = [...new Set(before)].sort().map((s) => s + 1);
  const next = steps.slice(step + 1, step + 3);
  return [
    `🔮 What usually comes next\nThis reads like step ${step + 1} of ${steps.length} in a ${name}, where they ${steps[step]!.does}.`,
    seen.length ? `You showed me step ${seen.join(" and ")} earlier, so it is moving forward.` : "",
    next.length
      ? next.map((s, i) => `• ${i ? "After that" : "Next"}, they may ${s.does}.`).join("\n")
      : "• This is usually the last step. Later, someone may offer to recover your money for a fee. That is a scam too.",
    "This is a common pattern, not a certainty. If it happens, stop replying and do not pay.",
  ].filter(Boolean).join("\n");
}

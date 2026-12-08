# Accounts: cash, cards and loans (design draft)

Status: draft for discussion. Nothing here is built yet.

## Goal

Answer four questions from one place, every month:

1. **Free to spend**: what's left until payday after bills are covered. This is Home's number today and stays first.
2. **Spending**: what you bought this month, however you paid for it.
3. **Paying**: what left your bank account this month: bills, card payments, EMIs and cash purchases.
4. **Debt**: what you owe right now on every card, card installment plan and loan.

Spending and Paying are different on purpose. A $1,200 phone bought on a card and split into 12 installments is $1,200 of
spending in the month you bought it, and $100 of paying in each of the next 12 months. Keeping both numbers is what lets
the app tell the truth about cards without double counting.

## Concepts

**Account**: where money is kept or owed.

| Type | Balance means | Optional details |
| --- | --- | --- |
| Cash | Money you have (your bank account) | |
| Card | What you owe on the card | Limit, statement day, due day |
| Loan | What you still owe | The EMI schedule that pays it |

Today's opening balance becomes the first Cash account. Someone who never adds a card or loan sees no change.

**Paid from**: every expense and income gets an account. It defaults to Cash, and the picker shows only once a second
account exists.

**Transfer**: money moving between your own accounts, such as paying a card from Cash. A transfer is never spending.

**Installment plan**: part of a card balance the bank converted into fixed monthly payments (card EMI). It belongs to its
card, holds the amount converted, the number of months and the monthly amount the bank states, and each month it moves
one installment onto the card's bill.

**Balance update**: entering what the lender or card app says you owe now. The difference from the app's own figure is
recorded as interest and fees. No APR maths: the lender's number is always right.

## What each event does

| Event | Cash | Card owed | Plan owed | Loan owed | Spending | Paying |
| --- | --- | --- | --- | --- | --- | --- |
| Buy with cash | − amount | | | | + amount | + amount |
| Buy on a card | | + amount | | | + amount | |
| Convert a card purchase to installments | | − amount | + amount | | | |
| Monthly installment billed | | + installment | − installment | | | |
| Bank adds interest or a fee (balance update) | | + difference | | + difference | + difference, as Interest and fees | |
| Pay the card (transfer) | − amount | − amount | | | | + amount |
| Pay a loan EMI (transfer) | − amount | | | − amount | see open question 1 | + amount |
| Income | + amount | | | | | |

Debt = every card owed + every plan owed + every loan owed.

## Free to spend with cards

A card with a due day turns its balance into a bill in Upcoming on that day, so a card bill due before payday is reserved
like any other bill. Without this, spending on a card would make Free to spend look better than it is. A card without a
due day shows its balance on the Accounts page with a note to add one.

## Screens

- **Home**: one line under the balance card, e.g. "Cards $1,240 · Loans $18,500", opening the Accounts page.
- **Accounts page**: each account with its balance, due date, limit used and installment plans. Tapping one opens the
  Ledger filtered to it. Each loan shows a debt-free date worked out from its balance and EMI.
- **Entry sheet**: "Paid from" picker; "Transfer" as a third type beside Expense and Income.
- **Card purchase**: "Convert to installments" on a recorded card expense: months and monthly amount, as the bank states them.
- **Ledger filters**: Account.
- **Charts**: Spending as today, plus Paying and Debt over time.

## Moving existing data

- The opening balance becomes the Cash account's starting balance.
- "Turn a tag into a card" links every entry carrying a tag, such as #Amex, to a new card, and can remove the tag.
- EMI schedules can be linked to a new loan, so each payment reduces it from then on.
- The backup format moves to version 9. Older backups import, with everything on the Cash account.

## Build order

1. Cash and cards: accounts, Paid from, transfers, card balances, the due-day bill, the Accounts page, tag to card.
2. Loans: balance updates, linking an EMI schedule, debt-free dates.
3. Card installment plans: converting a purchase, monthly billing onto the card.
4. Paying and Debt on Charts, limit warnings, statement days.

## Open questions

1. **Is a loan EMI spending?** With a Paying number, a loan EMI can be a transfer and still be visible every month. But
   then the loan's purchase (a car, a phone) was never spending in this app, so the charts would show no spending on it at
   all. Options: count the EMI as spending (today's behavior), or record the purchase as spending when the loan starts.
2. **Statements**: should a card's bill be the full balance on its due day, or only what was spent up to its statement
   day? The statement day is more accurate but needs one more setting per card.
3. **Paying a card partly**: if you pay less than the bill, does the rest stay owed silently, or does Home flag it?
4. **Several cash accounts** (checking and savings): one Cash account covers the first version; is a second ever needed?

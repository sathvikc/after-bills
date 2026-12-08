# Accounts: cash, savings, cards and loans (design draft)

Status: draft for discussion. Nothing here is built yet.

## Goal

Answer these from one place, every month:

1. **Free to spend**: what's left until payday after bills and card balances are covered. Home's number, and it stays first.
2. **Spending**: what this month cost you. Purchases, bills, and each installment or EMI in the month it's due.
3. **Paying**: what left your spending accounts this month, to anyone but yourself: bills, purchases, card payments, EMIs.
4. **Debt**: what you owe right now on every card, card EMI and loan.
5. **Saved**: what you moved into savings and investment accounts this month.

## Decisions

- **An EMI is spending when each payment is due, not when the thing was bought.** A loan EMI and a card EMI (a card
  purchase the bank split into monthly payments) both count every month, so the monthly cost of each stays in view when
  deciding on the next one. A card purchase turned into an EMI stops counting as one purchase; its EMI payments count instead.
- **An EMI ends, a subscription doesn't.** An EMI is a fixed number of payments that stops on its own; a subscription
  repeats until you cancel it. Both are recurring spending, but only an EMI is debt.
- **A card bill is paid like any entry**: record a transfer from the account you paid from when you pay it. No statement
  days to set up.
- **A partly paid card simply stays owed.** The rest shows in the card's balance and in Debt; nothing else flags it.
- **There can be several money accounts**: checking, savings, investments. Each card and loan can name the account that
  usually pays it, so its payment picks that account on its own.
- **Savings and investments track only what you move in and out.** The app follows where money goes; it doesn't follow
  market value, interest earned or retirement plans like a 401(k).

## Account types

| Type | Balance means | Counts toward Free to spend | Optional details |
| --- | --- | --- | --- |
| Spending | Money you spend from (checking, cash) | Yes | |
| Savings | Money set aside (savings, emergency fund) | No | |
| Investment | Money you've moved into investments | No | |
| Card | What you owe on the card | Its balance is held back | Limit, usually paid from, card EMIs |
| Loan | What you still owe | Its EMI is a bill, as today | Usually paid from, its EMI schedule |

Today's opening balance becomes the first Spending account. Someone who never adds another account sees no change.

**Paid from**: every expense and income gets an account. It defaults to the first Spending account, and the picker shows
only once a second account exists.

**Transfer**: money moving between your own accounts: paying a card or a loan, or moving money to savings. A transfer is
never spending; it's paying when it goes to a card or loan, and saved when it goes to savings or investments.

**Card EMI**: a card purchase the bank turned into fixed monthly payments. It belongs to its card, holds the amount
converted, the number of months and the monthly amount the bank states, and each month it moves one payment onto the card.

**Balance update**: entering what the lender or card app says you owe now. The app sets the balance to it and keeps the
difference as an adjustment. No APR maths: the lender's number is always right.

## What each event does

| Event | Spending account | Card owed | Card EMI owed | Loan owed | Spending | Paying |
| --- | --- | --- | --- | --- | --- | --- |
| Buy from a spending account | − amount | | | | + amount | + amount |
| Buy on a card | | + amount | | | + amount | |
| Turn a card purchase into an EMI | | − amount | + amount | | − amount (the purchase stops counting) | |
| Card EMI payment billed onto the card | | + payment | − payment | | + payment | |
| Card interest or a fee (balance update) | | + difference | | | + difference, as Interest and fees | |
| Pay the card (transfer) | − amount | − amount | | | | + amount |
| Pay a loan EMI (transfer) | − amount | | | − amount | + amount | + amount |
| Loan balance update | | | | set to the lender's figure | | |
| Move to savings or investments (transfer) | − amount | | | | | |
| Income | + amount | | | | | |

Debt = every card owed + every card EMI owed + every loan owed.

Two rules keep this from double counting:

- A loan EMI already counts as spending in full, so a loan balance update changes only what's owed. The interest inside
  the EMI was counted when the EMI was paid.
- Card interest is new money owed that no entry counted, so a card balance update counts the difference as spending.

## Free to spend with cards

Free to spend = spending accounts − unpaid bills due by payday − what you owe on cards.

A card balance is money already spent that hasn't left the bank yet, so it's held back in full. Card EMI payments that
haven't been billed yet are not held back; each joins the card in the month it's billed. Savings and investment accounts
don't count, so moving money to savings lowers Free to spend, as it should.

## Screens

- **Home**: one line under the balance card, e.g. "Cards $1,240 · Loans $18,500 · Saved $500", opening the Accounts page.
- **Accounts page**: each account with its balance, limit used, card EMIs and the account that usually pays it.
  Tapping one opens the Ledger filtered to it. Each loan shows a debt-free date from its balance and EMI.
- **Entry sheet**: a "Paid from" picker; "Transfer" as a third type beside Expense and Income.
- **Card purchase**: "Turn into EMI" on a recorded card expense: months and monthly amount, as the bank states them.
- **Ledger filters**: Account.
- **Charts**: Spending as today, plus Paying, Saved and Debt over time.

## Moving existing data

- The opening balance becomes the first Spending account's starting balance.
- "Turn a tag into a card" links every entry carrying a tag, such as #Amex, to a new card, and can remove the tag.
- An EMI schedule can be linked to a new loan, so each payment reduces it from then on.
- The backup format moves to version 9. Older backups import, with everything on the first Spending account.

## Build order

1. Accounts and cards: spending, savings and card accounts, Paid from, transfers, card balances held back in Free to
   spend, the Accounts page, tag to card.
2. Loans: balance updates, linking an EMI schedule, debt-free dates.
3. Card EMIs: turning a purchase into an EMI, monthly billing onto the card.
4. Paying, Saved and Debt on Charts, card limit warnings, investment accounts.

Later, if useful: Recurring could mark each schedule as an EMI (ends, shows payments left) or a subscription (until
canceled), so the monthly total splits into debt being paid off and costs you could cancel.

## Open questions

1. **Holding back the whole card balance** can make Free to spend drop sharply on the day you start using cards, even when
   the card isn't due for weeks. It's the honest number, but should Home explain the drop the first time?

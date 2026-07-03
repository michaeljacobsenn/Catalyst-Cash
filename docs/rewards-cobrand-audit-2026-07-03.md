# Co-brand rewards audit - 2026-07-03

Scope: airline, hotel, and travel co-brand cards touched by the merchant-gating fix. Brand-exclusive earning rates were moved to merchant-aware rules; generic travel keeps only source-supported generic travel rates.

## Issuer sources

- JetBlue Plus Card: https://cards.barclaycardus.com/banking/cards/jetblue-plus-card/
- JetBlue Card: https://cards.barclaycardus.com/banking/cards/jetblue-card/
- JetBlue Business Card: https://cards.barclaycardus.com/banking/cards/jetblue-business-card/
- Alaska Airlines Visa Signature credit card: https://www.bankofamerica.com/credit-cards/products/alaska-airlines-credit-card/
- Alaska Airlines Visa Business card: https://business.bankofamerica.com/en/credit-cards/atmos-rewards
- Free Spirit Travel More World Elite Mastercard: https://www.spirit.com/s/creditcards
- IHG One Rewards Premier: https://creditcards.chase.com/travel-credit-cards/ihg-rewards-club/premier
- IHG One Rewards Traveler: https://creditcards.chase.com/travel-credit-cards/ihg-rewards-club/traveler
- IHG One Rewards Premier Business: https://creditcards.chase.com/business-credit-cards/ihg/business-premier
- World of Hyatt Business: https://creditcards.chase.com/business-credit-cards/world-of-hyatt/hyatt-business-card
- Aeroplan: https://creditcards.chase.com/travel-credit-cards/aircanada/aeroplan
- British Airways Visa Signature: https://creditcards.chase.com/avios/britishairways
- Aer Lingus Visa Signature: https://creditcards.chase.com/avios/aerlingus
- Iberia Visa Signature: https://creditcards.chase.com/avios/iberia
- Citi / AAdvantage Platinum Select World Elite Mastercard: https://www.citi.com/credit-cards/citi-aadvantage-platinum-select-world-elite-mastercard
- American Airlines AAdvantage MileUp Card: https://www.citi.com/credit-cards/aadvantage-mile-up-credit-card
- Citi / AAdvantage Executive World Elite Mastercard: https://www.citi.com/credit-cards/citi-aadvantage-executive-world-elite-mastercard
- Citi / AAdvantage Globe Mastercard: https://www.citi.com/credit-cards/citi-aadvantage-globe-mastercard
- Citi / AAdvantage Business World Elite Mastercard: https://www.citi.com/credit-cards/citi-aadvantage-business-credit-card
- AAdvantage Aviator Red World Elite Mastercard: https://cards.barclaycardus.com/banking/cards/aadvantage-aviator-red-world-elite-mastercard/
- AAdvantage Aviator Silver World Elite Mastercard: https://gif.barclaycardus.com/servicing/fd2277d3/img/aa1/rewardsTnC/AA_Silver_MAR2015_RwdTC.pdf
- AAdvantage Aviator Business Mastercard: https://cards.barclaycardus.com/banking/cards/aadvantage-aviator-world-elite-business-mastercard/
- Wyndham Rewards Earner Card: https://cards.barclaycardus.com/banking/cards/wyndham-rewards-earner-card/
- Wyndham Rewards Earner Plus Card: https://cards.barclaycardus.com/banking/cards/wyndham-rewards-earner-plus-card/
- Wyndham Rewards Earner Business Card: https://cards.barclaycardus.com/banking/cards/wyndham-rewards-earner-business-card/
- Choice Privileges Select Mastercard: https://creditcards.wellsfargo.com/choice-hotels-privileges-select-mastercard/
- Choice Privileges Mastercard: https://creditcards.wellsfargo.com/choice-hotel-privileges-mastercard/
- Hawaiian Airlines World Elite Mastercard: https://cards.barclaycardus.com/?p=hawaiian
- Hawaiian Airlines Business Mastercard: https://cards.barclaycardus.com/banking/credit-card/hawaiian-airlines/combo-app/hawaiian-bha-boh---combo-app/
- Frontier Airlines World Mastercard: https://cards.barclaycardus.com/banking/cards/frontier-airlines-world-mastercard/
- Carnival World Mastercard: https://cards.barclaycardus.com/banking/cards/carnival-world-mastercard/
- Holland America Line Rewards Visa Card: https://cards.barclaycardus.com/credit-card/3c704814-ae3a-4640-9c2a-0cb9705a8a35
- Princess Cruises Rewards Visa Card: https://cards.barclaycardus.com/banking/credit-card/princess/child/princess_cruises_rewards_visa_card/

## Audit notes

- Existing Southwest, United, Marriott, Delta, Hilton, and Hyatt personal card entries already used merchant-aware bonus rules for brand rates, so this change did not rewrite those earning structures.
- JetBlue Plus no longer models gas as 2x because the issuer page reviewed for this run lists 2x restaurants and eligible grocery stores, not gas.
- AAdvantage Aviator Business has no modeled office-supply category in the current app taxonomy; eligible office-supply earning is noted but not scored as a generic category.

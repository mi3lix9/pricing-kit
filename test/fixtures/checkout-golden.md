# Checkout calculation test catalog

Profile: **SAR-VAT-CHECKOUT-REFERENCE-1**. Created 1 October 2026.

**220 test specifications:** 136 numerical golden fixtures, 36 invalid-input fixtures, 24 property tests and 24 workflow/integration tests. Only fixture arithmetic has been checked here; the application, ZATCA SDK and payment integrations have not been run.

Read `README.md` before using the expected values. Every amount is SAR. Default is VAT-exclusive pricing, standard 15% VAT, sequential item then order discounts, followed by non-compounding service charges on discounted merchandise. Gross inputs are explicitly marked. Each finalized monetary field is posted to cents; fractions within a field are not prematurely rounded.

The JSON fixtures include every line result, document discount, document charge, tax bucket, allocation trace and total. This catalog is the readable index; JSON inputs resolve any shorthand ambiguity.

## A. Baseline and quantities

| ID | Scenario and exact input | Net after adjustments | VAT | Invoice total | Amount due |
|---|---|---:|---:|---:|---:|
| A-01 | **Single VAT-exclusive item**<br>A: 1 x 100.00 net | 100.00 | 15.00 | 115.00 | 115.00 |
| A-02 | **Three units, quantity multiplies price**<br>A: 3 x 100 net | 300.00 | 45.00 | 345.00 | 345.00 |
| A-03 | **Two different lines**<br>A: 1 x 100 net<br>B: 1 x 50 net | 150.00 | 22.50 | 172.50 | 172.50 |
| A-04 | **VAT-inclusive 115 converts to net 100**<br>A: 1 x 115 gross | 100.00 | 15.00 | 115.00 | 115.00 |
| A-05 | **Three VAT-inclusive units**<br>A: 3 x 115 gross | 300.00 | 45.00 | 345.00 | 345.00 |
| A-06 | **VAT-inclusive 100 has repeating net decimal**<br>A: 1 x 100 gross | 86.96 | 13.04 | 100.00 | 100.00 |
| A-07 | **Mixed inclusive and exclusive inputs**<br>A: 1 x 115 gross<br>B: 1 x 100 net | 200.00 | 30.00 | 230.00 | 230.00 |
| A-08 | **Decimal retail price**<br>A: 3 x 19.99 net | 59.97 | 9.00 | 68.97 | 68.97 |
| A-09 | **Decimal inclusive retail price**<br>A: 3 x 19.99 gross | 52.15 | 7.82 | 59.97 | 59.97 |
| A-10 | **Fractional quantity 1.25**<br>A: 1.25 x 80 net | 100.00 | 15.00 | 115.00 | 115.00 |
| A-11 | **Small fractional quantity**<br>A: 0.125 x 20 net | 2.50 | 0.38 | 2.88 | 2.88 |
| A-12 | **Three-decimal quantity**<br>A: 2.345 x 12.50 net | 29.31 | 4.40 | 33.71 | 33.71 |
| A-13 | **Price quoted per 100 units**<br>A: 4 x 250 net / price base 100 | 10.00 | 1.50 | 11.50 | 11.50 |
| A-14 | **Zero-price ordinary commercial line**<br>A: 1 x 0 net<br>Note: Arithmetic-only: assumes no deemed-supply tax obligation; free-supply classification is tested separately. | 0.00 | 0.00 | 0.00 | 0.00 |
| A-15 | **Empty cart preview is zero, not an issuable invoice**<br>Empty preview | 0.00 | 0.00 | 0.00 | 0.00 |
| A-16 | **Same SKU represented by distinct line IDs**<br>A: 1 x 10 net<br>B: 1 x 10 net | 20.00 | 3.00 | 23.00 | 23.00 |

## D. Item discounts

| ID | Scenario and exact input | Net after adjustments | VAT | Invoice total | Amount due |
|---|---|---:|---:|---:|---:|
| D-01 | **Item percentage discount 10%**<br>A: 1 x 100.00 net; discounts 10% | 90.00 | 13.50 | 103.50 | 103.50 |
| D-02 | **Item fixed net discount 10**<br>A: 1 x 100.00 net; discounts 10 net / line | 90.00 | 13.50 | 103.50 | 103.50 |
| D-03 | **Item fixed gross discount 11.50**<br>A: 1 x 100.00 net; discounts 11.50 gross / line | 90.00 | 13.50 | 103.50 | 103.50 |
| D-04 | **Fixed net discount once per line, quantity 3**<br>A: 3 x 100 net; discounts 10 net / line | 290.00 | 43.50 | 333.50 | 333.50 |
| D-05 | **Fixed net discount per unit, quantity 3**<br>A: 3 x 100 net; discounts 10 net / unit | 270.00 | 40.50 | 310.50 | 310.50 |
| D-06 | **Fixed gross discount per unit**<br>A: 3 x 115 gross; discounts 11.50 gross / unit | 270.00 | 40.50 | 310.50 | 310.50 |
| D-07 | **100% item discount**<br>A: 1 x 100.00 net; discounts 100%<br>Note: Ordinary commercial discount arithmetic; deemed supplies require separate classification. | 0.00 | 0.00 | 0.00 | 0.00 |
| D-08 | **Oversized fixed item discount is capped and disclosed**<br>A: 1 x 100.00 net; discounts 150 net / line | 0.00 | 0.00 | 0.00 | 0.00 |
| D-09 | **Two sequential 10% item discounts are not 20%**<br>A: 1 x 100.00 net; discounts 10% then 10% | 81.00 | 12.15 | 93.15 | 93.15 |
| D-10 | **One 20% item discount differs from D-09**<br>A: 1 x 100.00 net; discounts 20% | 80.00 | 12.00 | 92.00 | 92.00 |
| D-11 | **Percentage then fixed item discount**<br>A: 1 x 100.00 net; discounts 10% then 10 net / line | 80.00 | 12.00 | 92.00 | 92.00 |
| D-12 | **Fixed then percentage item discount**<br>A: 1 x 100.00 net; discounts 10 net / line then 10% | 81.00 | 12.15 | 93.15 | 93.15 |
| D-13 | **Fractional percentage discount**<br>A: 1 x 100.00 net; discounts 12.5% | 87.50 | 13.13 | 100.63 | 100.63 |
| D-14 | **99.99% discount leaves one halala of net**<br>A: 1 x 100.00 net; discounts 99.99% | 0.01 | 0.00 | 0.01 | 0.01 |
| D-15 | **Zero percentage discount changes nothing**<br>A: 1 x 100.00 net; discounts 0% | 100.00 | 15.00 | 115.00 | 115.00 |
| D-16 | **Zero fixed discount changes nothing**<br>A: 1 x 100.00 net; discounts 0 net / line | 100.00 | 15.00 | 115.00 | 115.00 |
| D-17 | **Inclusive price with percentage discount**<br>A: 1 x 115 gross; discounts 10% | 90.00 | 13.50 | 103.50 | 103.50 |
| D-18 | **Inclusive price with 10 gross discount**<br>A: 1 x 115 gross; discounts 10 gross / line | 91.30 | 13.70 | 105.00 | 105.00 |
| D-19 | **Item discount cap: 50% capped at 20 net**<br>A: 1 x 100.00 net; discounts 50%; max net 20.00 | 80.00 | 12.00 | 92.00 | 92.00 |
| D-20 | **Free line does not consume fixed discount**<br>A: 1 x 0 net; discounts 10 net / line | 0.00 | 0.00 | 0.00 | 0.00 |

## O. Order discounts and allocation

| ID | Scenario and exact input | Net after adjustments | VAT | Invoice total | Amount due |
|---|---|---:|---:|---:|---:|
| O-01 | **Order percentage discount**<br>A: 1 x 100 net<br>B: 1 x 200 net<br>Order discount: 10% | 270.00 | 40.50 | 310.50 | 310.50 |
| O-02 | **Order fixed net discount allocated 10 and 20**<br>A: 1 x 100 net<br>B: 1 x 200 net<br>Order discount: 30 net / order | 270.00 | 40.50 | 310.50 | 310.50 |
| O-03 | **Order fixed gross discount 34.50**<br>A: 1 x 100 net<br>B: 1 x 200 net<br>Order discount: 34.50 gross / order | 270.00 | 40.50 | 310.50 | 310.50 |
| O-04 | **Item 10% then order 10%**<br>A: 1 x 100.00 net; discounts 10%<br>Order discount: 10% | 81.00 | 12.15 | 93.15 | 93.15 |
| O-05 | **Order discount after unequal item discounts**<br>A: 1 x 100.00 net; discounts 50%<br>B: 1 x 100.00 net<br>Order discount: 30 net / order | 120.00 | 18.00 | 138.00 | 138.00 |
| O-06 | **Order discount eligible only on line A**<br>A: 1 x 100.00 net<br>B: 1 x 100.00 net<br>Order discount: 10%; eligible=A | 190.00 | 28.50 | 218.50 | 218.50 |
| O-07 | **Oversized order fixed discount capped at eligible total**<br>A: 1 x 20 net<br>B: 1 x 30 net<br>Order discount: 100 net / order | 0.00 | 0.00 | 0.00 | 0.00 |
| O-08 | **Oversized discount cannot touch excluded line**<br>A: 1 x 20 net<br>B: 1 x 30 net<br>Order discount: 100 net / order; eligible=A | 30.00 | 4.50 | 34.50 | 34.50 |
| O-09 | **100% order discount**<br>A: 1 x 100.00 net<br>B: 1 x 50 net<br>Order discount: 100% | 0.00 | 0.00 | 0.00 | 0.00 |
| O-10 | **Two sequential order percentages**<br>A: 1 x 100.00 net<br>Order discount: 10% then 10% | 81.00 | 12.15 | 93.15 | 93.15 |
| O-11 | **Order percentage then fixed**<br>A: 1 x 100.00 net<br>Order discount: 10% then 10 net / order | 80.00 | 12.00 | 92.00 | 92.00 |
| O-12 | **Order fixed then percentage**<br>A: 1 x 100.00 net<br>Order discount: 10 net / order then 10% | 81.00 | 12.15 | 93.15 | 93.15 |
| O-13 | **Zero-weight line receives no order discount**<br>A: 1 x 0 net<br>B: 1 x 100.00 net<br>Order discount: 10 net / order | 90.00 | 13.50 | 103.50 | 103.50 |
| O-14 | **No eligible lines: valid coupon applies zero**<br>A: 1 x 100.00 net<br>Order discount: 10 net / order; eligible=none | 100.00 | 15.00 | 115.00 | 115.00 |
| O-15 | **Order percentage cap**<br>A: 1 x 100.00 net<br>B: 1 x 100.00 net<br>Order discount: 50%; max net 30.00 | 170.00 | 25.50 | 195.50 | 195.50 |
| O-16 | **Zero order discount**<br>A: 1 x 100.00 net<br>Order discount: 0 net / order | 100.00 | 15.00 | 115.00 | 115.00 |

## C. Item and order service charges

| ID | Scenario and exact input | Net after adjustments | VAT | Invoice total | Amount due |
|---|---|---:|---:|---:|---:|
| C-01 | **Fixed item service charge, net**<br>A: 1 x 100.00 net; fees 10 net / line | 110.00 | 16.50 | 126.50 | 126.50 |
| C-02 | **Fixed item service charge, gross**<br>A: 1 x 100.00 net; fees 11.50 gross / line | 110.00 | 16.50 | 126.50 | 126.50 |
| C-03 | **Item fixed charge once on quantity 3**<br>A: 3 x 100 net; fees 10 net / line | 310.00 | 46.50 | 356.50 | 356.50 |
| C-04 | **Item fixed charge per unit on quantity 3**<br>A: 3 x 100 net; fees 10 net / unit | 330.00 | 49.50 | 379.50 | 379.50 |
| C-05 | **10% item service charge**<br>A: 1 x 100.00 net; fees 10% | 110.00 | 16.50 | 126.50 | 126.50 |
| C-06 | **Fixed taxable order service charge**<br>A: 1 x 100.00 net<br>Order fees: 10 net / order; tax=S@15% | 110.00 | 16.50 | 126.50 | 126.50 |
| C-07 | **Gross taxable order service charge**<br>A: 1 x 100.00 net<br>Order fees: 11.50 gross / order; tax=S@15% | 110.00 | 16.50 | 126.50 | 126.50 |
| C-08 | **10% taxable order service charge**<br>A: 1 x 100.00 net<br>Order fees: 10%; tax=S@15% | 110.00 | 16.50 | 126.50 | 126.50 |
| C-09 | **Item and order fixed charges together**<br>A: 1 x 100.00 net; fees 5 net / line<br>Order fees: 10 net / order; tax=S@15% | 115.00 | 17.25 | 132.25 | 132.25 |
| C-10 | **Item fee after item discount**<br>A: 1 x 100.00 net; discounts 20%; fees 10% | 88.00 | 13.20 | 101.20 | 101.20 |
| C-11 | **Item fee after order discount**<br>A: 1 x 100.00 net; fees 10%<br>Order discount: 20% | 88.00 | 13.20 | 101.20 | 101.20 |
| C-12 | **Order fee after order discount**<br>A: 1 x 100.00 net<br>Order discount: 20%<br>Order fees: 10%; tax=S@15% | 88.00 | 13.20 | 101.20 | 101.20 |
| C-13 | **Explicit alternate basis: item fee on original merchandise**<br>A: 1 x 100.00 net; discounts 20%; fees 10%; base=originalMerchandise | 90.00 | 13.50 | 103.50 | 103.50 |
| C-14 | **Explicit alternate basis: order fee on original merchandise**<br>A: 1 x 100.00 net<br>Order discount: 20%<br>Order fees: 10%; base=originalMerchandise; tax=S@15% | 90.00 | 13.50 | 103.50 | 103.50 |
| C-15 | **Two item percentage fees do not compound by default**<br>A: 1 x 100.00 net; fees 10% then 10% | 120.00 | 18.00 | 138.00 | 138.00 |
| C-16 | **Explicit compounded second item percentage fee**<br>A: 1 x 100.00 net; fees 10% then 10%; base=afterAllDiscountsAndPriorLineCharges | 121.00 | 18.15 | 139.15 | 139.15 |
| C-17 | **Two order percentage fees do not compound by default**<br>A: 1 x 100.00 net<br>Order fees: 10%; tax=S@15% then 10%; tax=S@15% | 120.00 | 18.00 | 138.00 | 138.00 |
| C-18 | **Explicit compounded second order percentage fee**<br>A: 1 x 100.00 net<br>Order fees: 10%; tax=S@15% then 10%; base=afterAllDiscountsAndAllPriorCharges; tax=S@15% | 121.00 | 18.15 | 139.15 | 139.15 |
| C-19 | **Order percentage excludes item charges by default**<br>A: 1 x 100.00 net; fees 10 net / line<br>Order fees: 10%; tax=S@15% | 120.00 | 18.00 | 138.00 | 138.00 |
| C-20 | **Order percentage explicitly includes item charges**<br>A: 1 x 100.00 net; fees 10 net / line<br>Order fees: 10%; base=afterAllDiscountsAndItemCharges; tax=S@15% | 121.00 | 18.15 | 139.15 | 139.15 |
| C-21 | **Fixed fee remains after 100% goods discount**<br>A: 1 x 100.00 net<br>Order discount: 100%<br>Order fees: 10 net / order; tax=S@15% | 10.00 | 1.50 | 11.50 | 11.50 |
| C-22 | **Percentage fee is zero after 100% goods discount**<br>A: 1 x 100.00 net<br>Order discount: 100%<br>Order fees: 10%; tax=S@15% | 0.00 | 0.00 | 0.00 | 0.00 |
| C-23 | **Percentage fee minimum**<br>A: 1 x 100.00 net<br>Order fees: 1%; tax=S@15%; min net 3.00 | 103.00 | 15.45 | 118.45 | 118.45 |
| C-24 | **Percentage fee maximum**<br>A: 1 x 100.00 net<br>Order fees: 20%; tax=S@15%; max net 10.00 | 110.00 | 16.50 | 126.50 | 126.50 |
| C-25 | **Fee percentage may exceed 100 when explicitly configured**<br>A: 1 x 100.00 net; fees 150% | 250.00 | 37.50 | 287.50 | 287.50 |
| C-26 | **Percentage order fee restricted to one line**<br>A: 1 x 100.00 net<br>B: 1 x 50 net<br>Order fees: 10%; eligible=B; tax=S@15% | 155.00 | 23.25 | 178.25 | 178.25 |

## V. VAT categories and classification

| ID | Scenario and exact input | Net after adjustments | VAT | Invoice total | Amount due |
|---|---|---:|---:|---:|---:|
| V-01 | **Zero-rated line**<br>A: 1 x 100.00 net [Z] | 100.00 | 0.00 | 100.00 | 100.00 |
| V-02 | **Exempt line**<br>A: 1 x 100.00 net [E] | 100.00 | 0.00 | 100.00 | 100.00 |
| V-03 | **Outside-scope line, internal zero rate**<br>A: 1 x 100.00 net [O]<br>Note: Internal rate 0 is computational only; XML category O must follow the current category-specific rate/reason rules. | 100.00 | 0.00 | 100.00 | 100.00 |
| V-04 | **Standard plus zero-rated merchandise**<br>A: 1 x 100.00 net<br>B: 1 x 100.00 net [Z] | 200.00 | 15.00 | 215.00 | 215.00 |
| V-05 | **Standard plus exempt merchandise**<br>A: 1 x 100.00 net<br>B: 1 x 100.00 net [E] | 200.00 | 15.00 | 215.00 | 215.00 |
| V-06 | **Standard, zero-rated and exempt stay distinct**<br>A: 1 x 100.00 net<br>B: 1 x 100.00 net [Z]<br>C: 1 x 100.00 net [E] | 300.00 | 15.00 | 315.00 | 315.00 |
| V-07 | **Mixed-category 10% order discount**<br>A: 1 x 100.00 net<br>B: 1 x 100.00 net [Z]<br>Order discount: 10% | 180.00 | 13.50 | 193.50 | 193.50 |
| V-08 | **Mixed-category fixed net order discount 20**<br>A: 1 x 100.00 net<br>B: 1 x 100.00 net [Z]<br>Order discount: 20 net / order | 180.00 | 13.50 | 193.50 | 193.50 |
| V-09 | **Mixed-category fixed gross order discount 21.50**<br>A: 1 x 100.00 net<br>B: 1 x 100.00 net [Z]<br>Order discount: 21.50 gross / order | 180.00 | 13.50 | 193.50 | 193.50 |
| V-10 | **Mixed-category fixed gross order discount 23**<br>A: 1 x 100.00 net<br>B: 1 x 100.00 net [Z]<br>Order discount: 23 gross / order | 178.60 | 13.40 | 192.00 | 192.00 |
| V-11 | **Same 23 discount expressed as net has different effect**<br>A: 1 x 100.00 net<br>B: 1 x 100.00 net [Z]<br>Order discount: 23 net / order | 177.00 | 13.28 | 190.28 | 190.28 |
| V-12 | **Discount only the taxable line in a mixed basket**<br>A: 1 x 100.00 net<br>B: 1 x 100.00 net [Z]<br>Order discount: 10%; eligible=A | 190.00 | 13.50 | 203.50 | 203.50 |
| V-13 | **Zero-rated merchandise plus separately taxable service**<br>A: 1 x 100.00 net [Z]<br>Order fees: 10 net / order; tax=S@15% | 110.00 | 1.50 | 111.50 | 111.50 |
| V-14 | **Taxable merchandise plus legally exempt separate service**<br>A: 1 x 100.00 net<br>Order fees: 10 net / order; tax=E@0%<br>Note: Hypothetical pre-classified exempt service, not a declaration that restaurant service charges are exempt. | 110.00 | 15.00 | 125.00 | 125.00 |
| V-15 | **Mixed basket with independent standard-rated order fee**<br>A: 1 x 100.00 net<br>B: 1 x 100.00 net [Z]<br>Order fees: 20 net / order; tax=S@15% | 220.00 | 18.00 | 238.00 | 238.00 |
| V-16 | **Explicit proportionally classified charge across VAT categories**<br>A: 1 x 100.00 net<br>B: 1 x 100.00 net [Z]<br>Order fees: 20 net / order; proportionalToItems<br>Note: Use only when the charge has been classified as additional consideration for the underlying supplies; not an automatic rule for delivery or service fees. | 220.00 | 16.50 | 236.50 | 236.50 |
| V-17 | **Zero-rated and exempt categories cannot merge at 0%**<br>A: 1 x 100.00 net [Z]<br>B: 1 x 100.00 net [E] | 200.00 | 0.00 | 200.00 | 200.00 |
| V-18 | **Item-associated service with different tax is a separate line**<br>A: 1 x 100.00 net [Z]<br>F: 1 x 10 net | 110.00 | 1.50 | 111.50 | 111.50 |

## R. Rounding and numerical boundaries

| ID | Scenario and exact input | Net after adjustments | VAT | Invoice total | Amount due |
|---|---|---:|---:|---:|---:|
| R-01 | **VAT half-halalas round half-up: 0.10 net**<br>A: 1 x 0.10 net | 0.10 | 0.02 | 0.12 | 0.12 |
| R-02 | **Two 0.03 net lines: bucket VAT 0.01, not 0.00**<br>A: 1 x 0.03 net<br>B: 1 x 0.03 net | 0.06 | 0.01 | 0.07 | 0.07 |
| R-03 | **Two 0.10 net lines: bucket VAT 0.03, not 0.04**<br>A: 1 x 0.10 net<br>B: 1 x 0.10 net | 0.20 | 0.03 | 0.23 | 0.23 |
| R-04 | **Ten one-halala net lines**<br>00: 1 x 0.01 net<br>01: 1 x 0.01 net<br>02: 1 x 0.01 net<br>03: 1 x 0.01 net<br>04: 1 x 0.01 net<br>05: 1 x 0.01 net<br>06: 1 x 0.01 net<br>07: 1 x 0.01 net<br>08: 1 x 0.01 net<br>09: 1 x 0.01 net | 0.10 | 0.02 | 0.12 | 0.12 |
| R-05 | **Do not round unit 0.335 before multiplying by 3**<br>A: 3 x 0.335 net | 1.01 | 0.15 | 1.16 | 1.16 |
| R-06 | **Six-decimal unit price, three units**<br>A: 3 x 0.333333 net | 1.00 | 0.15 | 1.15 | 1.15 |
| R-07 | **Price 1.005 half-up final extension**<br>A: 1 x 1.005 net | 1.01 | 0.15 | 1.16 | 1.16 |
| R-08 | **Price 2.675 half-up final extension**<br>A: 1 x 2.675 net | 2.68 | 0.40 | 3.08 | 3.08 |
| R-09 | **Below half boundary**<br>A: 1 x 1.0049 net | 1.00 | 0.15 | 1.15 | 1.15 |
| R-10 | **Allocate 1.00 across three equal lines**<br>A: 1 x 1 net<br>B: 1 x 1 net<br>C: 1 x 1 net<br>Order discount: 1 net / order | 2.00 | 0.30 | 2.30 | 2.30 |
| R-11 | **Allocate 0.01 across three equal lines**<br>A: 1 x 1 net<br>B: 1 x 1 net<br>C: 1 x 1 net<br>Order discount: 0.01 net / order | 2.99 | 0.45 | 3.44 | 3.44 |
| R-12 | **Allocate 0.02 across three equal lines**<br>A: 1 x 1 net<br>B: 1 x 1 net<br>C: 1 x 1 net<br>Order discount: 0.02 net / order | 2.98 | 0.45 | 3.43 | 3.43 |
| R-13 | **Reorder input lines; residual stays on stable ID A**<br>C: 1 x 1 net<br>A: 1 x 1 net<br>B: 1 x 1 net<br>Order discount: 0.01 net / order | 2.99 | 0.45 | 3.44 | 3.44 |
| R-14 | **Tiny line is not made negative by allocation**<br>A: 1 x 0.01 net<br>B: 1 x 100 net<br>Order discount: 1 net / order | 99.01 | 14.85 | 113.86 | 113.86 |
| R-15 | **Three separately finalized 50% item discounts**<br>A: 1 x 0.01 net; discounts 50%<br>B: 1 x 0.01 net; discounts 50%<br>C: 1 x 0.01 net; discounts 50% | 0.00 | 0.00 | 0.00 | 0.00 |
| R-16 | **One finalized 50% order discount on three halalas**<br>A: 1 x 0.01 net<br>B: 1 x 0.01 net<br>C: 1 x 0.01 net<br>Order discount: 50% | 0.01 | 0.00 | 0.01 | 0.01 |
| R-17 | **One line with quantity 10 at 0.01 inclusive**<br>A: 10 x 0.01 gross<br>Accepted quote 0.10 | 0.09 | 0.01 | 0.10 | 0.10 |
| R-18 | **Ten separate 0.01 inclusive lines expose quote mismatch**<br>00: 1 x 0.01 gross<br>01: 1 x 0.01 gross<br>02: 1 x 0.01 gross<br>03: 1 x 0.01 gross<br>04: 1 x 0.01 gross<br>05: 1 x 0.01 gross<br>06: 1 x 0.01 gross<br>07: 1 x 0.01 gross<br>08: 1 x 0.01 gross<br>09: 1 x 0.01 gross<br>Accepted quote 0.10<br>Note: Expected quoteCheck.canCapture=false. Do not silently charge 0.12 for an accepted 0.10 quote. | 0.10 | 0.02 | 0.12 | 0.12 |
| R-19 | **Inclusive 0.04 cannot silently become payable 0.03**<br>A: 1 x 0.04 gross<br>Accepted quote 0.04<br>Note: Expected quoteCheck.canCapture=false. Requires an approved price/rounding policy before capture. | 0.03 | 0.00 | 0.03 | 0.03 |
| R-20 | **Large amount exceeds Number.MAX_SAFE_INTEGER in minor units**<br>A: 1 x 90071992547409.93 net<br>Note: Arithmetic stress fixture, not a recommendation to allow this transaction size operationally. | 90071992547409.93 | 13510798882111.49 | 103582791429521.42 | 103582791429521.42 |
| R-21 | **Large quantity times decimal unit price**<br>A: 1000000 x 999.99 net | 999990000.00 | 149998500.00 | 1149988500.00 | 1149988500.00 |
| R-22 | **Mixed gross coupon with a one-halala quote discrepancy**<br>A: 1 x 100.00 net<br>B: 1 x 100.00 net [Z]<br>Order discount: 20 gross / order<br>Accepted quote 195.00<br>Note: Expected quoteCheck.canCapture=false. Allocated gross discount sums to 20; rounded tax can still change the payable by 0.01. | 181.40 | 13.61 | 195.01 | 195.01 |
| R-23 | **Gross order fee 10 creates a one-halala accepted-quote mismatch**<br>A: 1 x 100.00 net<br>Order fees: 10 gross / order; tax=S@15%<br>Accepted quote 125.00<br>Note: Expected quoteCheck.canCapture=false. A gross fee must not silently increase the accepted total by 0.01. | 108.70 | 16.31 | 125.01 | 125.01 |
| R-24 | **Gross item fee 10 has the same rounding protection**<br>A: 1 x 100.00 net; fees 10 gross / line<br>Accepted quote 125.00<br>Note: Expected quoteCheck.canCapture=false. Item-level gross fees need the same protection as order fees. | 108.70 | 16.31 | 125.01 | 125.01 |
| R-25 | **Multiply per-unit gross charge before rounding its net**<br>A: 3 x 100 net; fees 0.04 gross / unit<br>Accepted quote 345.12<br>Note: Compute 3 x 0.04 / 1.15 then post 0.10 net fee; do not post 0.03 per unit and multiply to 0.09. | 300.10 | 45.02 | 345.12 | 345.12 |
| R-26 | **Tiny per-unit gross discount also needs accepted-quote protection**<br>A: 3 x 100 net; discounts 0.04 gross / unit<br>Accepted quote 344.88<br>Note: Expected quoteCheck.canCapture=false; preserve the original promised gross discount through an approved pricing/reconciliation policy. | 299.90 | 44.99 | 344.89 | 344.89 |

## X. Cross-feature regressions

| ID | Scenario and exact input | Net after adjustments | VAT | Invoice total | Amount due |
|---|---|---:|---:|---:|---:|
| X-01 | **Two lines with item/order discounts and item/order percentage fees**<br>A: 2 x 100 net; discounts 10%; fees 5%<br>B: 1 x 50 net; discounts 5 net / line; fees 2 net / line<br>Order discount: 10%<br>Order fees: 10%; tax=S@15% | 232.85 | 34.93 | 267.78 | 267.78 |
| X-02 | **Inclusive equivalent of X-01**<br>A: 2 x 115 gross; discounts 10%; fees 5%<br>B: 1 x 57.50 gross; discounts 5 net / line; fees 2 net / line<br>Order discount: 10%<br>Order fees: 10%; tax=S@15% | 232.85 | 34.93 | 267.78 | 267.78 |
| X-03 | **Fixed gross discounts and fees on inclusive items**<br>A: 2 x 115 gross; discounts 11.50 gross / unit; fees 5.75 gross / line<br>Order discount: 23 gross / order<br>Order fees: 11.50 gross / order; tax=S@15% | 175.00 | 26.25 | 201.25 | 201.25 |
| X-04 | **Standard and zero-rated discounts plus separately taxable delivery**<br>A: 1 x 100.00 net; discounts 10%<br>B: 1 x 100.00 net [Z]; discounts 20 net / line<br>Order discount: 10%<br>Order fees: 10 net / order; tax=S@15% | 163.00 | 13.65 | 176.65 | 176.65 |
| X-05 | **Full item discount, excluded second line, fixed order charge**<br>A: 1 x 100.00 net; discounts 100%<br>B: 1 x 50 net<br>Order discount: 20 net / order; eligible=A<br>Order fees: 5 net / order; tax=S@15% | 55.00 | 8.25 | 63.25 | 63.25 |
| X-06 | **Weighted goods with discount and per-unit charge**<br>A: 1.25 x 40 net; discounts 10%; fees 2 net / unit | 47.50 | 7.13 | 54.63 | 54.63 |
| X-07 | **Mixed-category proportional fee after order discount**<br>A: 1 x 100.00 net<br>B: 1 x 100.00 net [Z]<br>Order discount: 10%<br>Order fees: 10%; proportionalToItems | 198.00 | 14.85 | 212.85 | 212.85 |
| X-08 | **Item charge is not discounted a second time by order coupon**<br>A: 1 x 100.00 net; fees 10 net / line<br>Order discount: 10% | 100.00 | 15.00 | 115.00 | 115.00 |

## P. Settlement arithmetic

| ID | Scenario and exact input | Net after adjustments | VAT | Invoice total | Amount due |
|---|---|---:|---:|---:|---:|
| P-01 | **Partial prepayment reduces due, not taxable sales**<br>A: 1 x 100.00 net<br>Prepaid 30.00 | 100.00 | 15.00 | 115.00 | 85.00 |
| P-02 | **Full prepayment gives zero due**<br>A: 1 x 100.00 net<br>Prepaid 115.00 | 100.00 | 15.00 | 115.00 | 0.00 |
| P-03 | **Explicit approved positive payable rounding**<br>A: 1 x 0.04 gross<br>Approved payable rounding 0.01<br>Accepted quote 0.04<br>Note: Policy-dependent arithmetic only. Rounding changes payable, not taxable base or VAT; obtain tax/accounting approval. | 0.03 | 0.00 | 0.03 | 0.04 |
| P-04 | **Explicit approved negative payable rounding**<br>00: 1 x 0.01 gross<br>01: 1 x 0.01 gross<br>02: 1 x 0.01 gross<br>03: 1 x 0.01 gross<br>04: 1 x 0.01 gross<br>05: 1 x 0.01 gross<br>06: 1 x 0.01 gross<br>07: 1 x 0.01 gross<br>08: 1 x 0.01 gross<br>09: 1 x 0.01 gross<br>Approved payable rounding -0.02<br>Accepted quote 0.10<br>Note: Policy-dependent arithmetic only; not blanket permission to hide calculation errors with rounding. | 0.10 | 0.02 | 0.12 | 0.10 |
| P-05 | **Discount plus prepayment**<br>A: 1 x 100.00 net<br>Order discount: 10%<br>Prepaid 50.00 | 90.00 | 13.50 | 103.50 | 53.50 |
| P-06 | **Service charge plus prepayment**<br>A: 1 x 100.00 net<br>Order fees: 10 net / order; tax=S@15%<br>Prepaid 100.00 | 110.00 | 16.50 | 126.50 | 26.50 |

## I. Invalid-input fixtures

These error-code names are the proposed test contract, not claims about the existing application. Map existing domain errors in the adapter. Each input in `invalid-fixtures.json` is concrete and invalid in one intended respect.

| ID | Invalid input | Expected error |
|---|---|---|
| I-01 | Money supplied as a JavaScript/JSON number, not a decimal string | `DECIMAL_STRING_REQUIRED` |
| I-02 | NaN string | `INVALID_DECIMAL` |
| I-03 | Infinity string | `INVALID_DECIMAL` |
| I-04 | Malformed decimal | `INVALID_DECIMAL` |
| I-05 | Negative sale unit price | `NEGATIVE_PRICE` |
| I-06 | Negative sale quantity | `INVALID_QUANTITY` |
| I-07 | Zero quantity must be removed before checkout | `INVALID_QUANTITY` |
| I-08 | Zero price base quantity | `INVALID_PRICE_BASE_QUANTITY` |
| I-09 | Negative price base quantity | `INVALID_PRICE_BASE_QUANTITY` |
| I-10 | Blank decimal string | `INVALID_DECIMAL` |
| I-11 | Scientific notation prohibited at the contract boundary | `INVALID_DECIMAL` |
| I-12 | Locale/grouping separator prohibited at the contract boundary | `INVALID_DECIMAL` |
| I-13 | Discount percentage exceeds 100 | `INVALID_DISCOUNT_PERCENTAGE` |
| I-14 | Negative discount percentage | `INVALID_DISCOUNT_PERCENTAGE` |
| I-15 | Negative fixed discount is not a surcharge | `NEGATIVE_DISCOUNT` |
| I-16 | Fixed discount has no inclusive/exclusive basis | `MISSING_AMOUNT_BASIS` |
| I-17 | Negative service charge is not an allowance | `NEGATIVE_CHARGE` |
| I-18 | Order service charge has no tax classification | `MISSING_CHARGE_TAX` |
| I-19 | Unrecognized percentage fee calculation basis | `INVALID_CALCULATION_BASIS` |
| I-20 | Duplicate line IDs | `DUPLICATE_LINE_ID` |
| I-21 | Duplicate adjustment IDs within order discount scope | `DUPLICATE_ADJUSTMENT_ID` |
| I-22 | Discount references an unknown line | `UNKNOWN_ELIGIBLE_LINE` |
| I-23 | Eligible line IDs contain duplicates | `DUPLICATE_ELIGIBLE_LINE` |
| I-24 | Unknown tax category | `INVALID_TAX_CATEGORY` |
| I-25 | Negative VAT rate | `INVALID_TAX_RATE` |
| I-26 | Zero-rated category has nonzero VAT rate | `TAX_CATEGORY_RATE_MISMATCH` |
| I-27 | Exempt category has nonzero VAT rate | `TAX_CATEGORY_RATE_MISMATCH` |
| I-28 | Standard-rated category has zero VAT rate | `TAX_CATEGORY_RATE_MISMATCH` |
| I-29 | Unsupported currency in this SAR-only reference profile | `UNSUPPORTED_CURRENCY` |
| I-30 | Empty checkout cannot become an invoice | `EMPTY_CHECKOUT` |
| I-31 | Negative prepayment | `INVALID_PREPAYMENT` |
| I-32 | Prepayment greater than invoice total in this sale profile | `PREPAYMENT_EXCEEDS_TOTAL` |
| I-33 | Nonzero payable rounding without approved policy | `UNAPPROVED_PAYABLE_ROUNDING` |
| I-34 | Charge minimum exceeds maximum | `INVALID_ADJUSTMENT_BOUNDS` |
| I-35 | Negative discount cap | `INVALID_ADJUSTMENT_BOUNDS` |
| I-36 | Fixed adjustment value has more than two decimal places | `INVALID_MONEY_SCALE` |

## PR. Property tests

Run these over generated carts in addition to the fixed golden fixtures. Preserve generator seeds and minimize every failure. Preconditions matter: do not turn conditional properties into universal assertions.

| ID | Property | Expected assertion |
|---|---|---|
| PR-01 | All invoice lines reconcile | For every valid generated cart, invoiceLineNet = merchandiseNet - itemDiscountNet + itemChargeNet, and effectiveNet = invoiceLineNet - orderDiscountNetAllocated. |
| PR-02 | Invoice net reconciles | lineNetTotal - documentDiscountNet + documentChargeNet = taxExclusive, exactly in integer minor units. |
| PR-03 | VAT category bases reconcile | For each category/rate, sum matching invoiceLineNet minus matching document allowances plus matching document charges equals the bucket netAmount. |
| PR-04 | VAT category amounts reconcile | Each bucket vatAmount is HALF_UP(bucket netAmount × rate / 100), at two decimals. Never use sum of rounded line VAT. |
| PR-05 | Invoice VAT reconciles | Sum of category vatAmount equals totals.vat exactly. |
| PR-06 | Gross and payable reconcile | taxExclusive + vat = taxInclusive; taxInclusive - prepaid + payableRounding = payable. |
| PR-07 | Discount allocation conserves net money | Every order discount appliedNet equals the sum of its allocations and the sum of its category-specific document allowances. |
| PR-08 | Gross coupon allocation conserves its requested basis | For each fixed gross coupon, sum allocated gross shares equals the capped gross coupon. Then independently check the final quoted payable; do not assume gross-share conservation alone guarantees the promised cash reduction. |
| PR-09 | VAT attribution conserves invoice VAT | Sum attributedInvoiceVat over effective lines and document charges equals totals.vat. This is a UI/internal allocation property, not a requirement to alter independent XML line VAT to match. |
| PR-10 | No negative sale line | Each effectiveNet, itemDiscountNet, orderDiscountNetAllocated, itemChargeNet and VAT bucket is nonnegative. Oversized fixed discounts cap at the eligible remaining base. |
| PR-11 | Exclusions are respected | An ineligible line gets no allocation from the excluded coupon. A zero-weight line gets zero, even if it wins a lexical tie. |
| PR-12 | Repeatability | Same input and policy version produce identical canonical results on every run. Do not depend on wall clock, database row order, random IDs or locale. |
| PR-13 | Input immutability | The calculator leaves input deeply unchanged, including nested discounts, service charges and tax classifications. |
| PR-14 | Line-order independence | Permute lines while preserving IDs. Totals and allocations keyed by line ID stay identical. Preserve adjustment sequence: discount order is intentionally significant. |
| PR-15 | Neutral adjustments | Adding zero discounts and zero charges does not change monetary totals. Audit records may gain a zero entry. |
| PR-16 | Discount monotonicity under explicit preconditions | For a same-rate basket with fixed eligibility, fixed fees, no promotion thresholds and no payable-rounding policy changes, increasing a valid discount cannot increase the payable. |
| PR-17 | Charge monotonicity under explicit preconditions | With all else fixed and no threshold/eligibility changes, increasing a nonnegative same-category fixed fee cannot reduce the total. |
| PR-18 | Exact inclusive/exclusive equivalence | Use representable pairs such as 100 net and 115 gross at 15%. Equivalent inputs produce the same posted result. Do not assume a universal round-trip identity for every one-halala price. |
| PR-19 | Formatting and serialization | All posted money is a fixed two-decimal string. JSON serialization and parsing preserves every digit; zero formats as 0.00, not -0.00. |
| PR-20 | Cross-runtime parity | Run the same fixtures on server, web, React Native and any PostgreSQL/SQLite calculation path. Every posted field must match; no tolerance-based comparison. |
| PR-21 | Same-rate category isolation | Adding an exempt or zero-rated line must not cause those categories to merge, even though both tax amounts are zero. |
| PR-22 | Scale stress without truncation | Generate supported high-precision unit prices, fractional quantities and large values beyond the safe-integer boundary. Compare against an independent exact-rational or high-precision-decimal oracle. |
| PR-23 | Split/merge is conditional, not a universal invariant | Only demand split/merge equality where posted monetary boundaries are unchanged. Explicitly retain R-17 versus R-18 as a counterexample and enforce accepted-quote protection. |
| PR-24 | Refund conservation across a sequence | For repeated partial refunds, cumulative net, VAT, discounts, fees and gross may not exceed their original refundable balances. Full reversal must exhaust each original balance exactly; preserve original allocations and resolve final-halalas explicitly. |

## IT. Workflow and integration tests

These need application/database/payment/XML adapters; they are acceptance specifications, not executed tests in this pack.

| ID | Scenario | Given / when / then |
|---|---|---|
| IT-01 | Full refund of a discounted invoice | Sell net 100 with 10% discount: net 90, VAT 13.50, total 103.50. Refund all refundable components: return 103.50, reverse net 90 and VAT 13.50, and reference the original invoice. |
| IT-02 | Partial refund uses original discount allocation | Sell two lines net 100 and 200 with net order discount 30: original discount shares 10 and 20. Returning the first line reverses net 90 and VAT 13.50, gross 103.50 when no fees are refundable. Do not reapply the original coupon to the surviving basket unless an explicitly agreed policy requires a separate adjustment. |
| IT-03 | Multiple unit refunds conserve final halalas | Sell one line quantity 3 at net 0.10: total net 0.30, VAT 0.05, gross 0.35. Three separate credit notes with net 0.10 would each round VAT to 0.02. Detect that this would over-reverse the original VAT by 0.01. Keep cash refunds within 0.35 and require an accountant-approved document/adjustment workflow, or aggregate returns where permitted; do not force VAT 0.01 into an otherwise invalid final credit note. |
| IT-04 | Historical tax rate on refund | Refund an invoice created under an earlier tax-policy version. Use the original tax treatment and recorded monetary balances, not today's tax rate or catalog price. |
| IT-05 | Fee refundability is explicit | Goods net 100 plus service net 10 at 15% produces 126.50. Goods-only refund returns 115.00 when the fee is nonrefundable; fee-inclusive refund returns 126.50. Assert both policies separately. |
| IT-06 | Cumulative over-refund is blocked | On an invoice with refundable gross 115, refund 80 then request another 40. Reject the second request or require an explicitly reduced request of 35; do not silently post a 120 total refund. |
| IT-07 | Gift balance is a tender, not automatically a discount | For the explicitly classified stored-value tender case: invoice 115, redeemed balance 30, card due 85. Net remains 100 and VAT remains 15. Separately test voucher classification; not all vouchers or loyalty schemes share this treatment. |
| IT-08 | Cash received is not invoice revenue | Invoice total 115; receive cash 120; cash applied 115 and change 5. Net and VAT remain 100 and 15, not 104.35 and 15.65. |
| IT-09 | Split payment | Invoice 115 paid by cash 50 and card 65: payment balance zero, one sale only, and one VAT amount of 15. |
| IT-10 | Provider retry does not duplicate capture | Retry the same payment idempotency key after a timeout. At most one successful financial capture and one allocation of the payment to the invoice. |
| IT-11 | Concurrent single-use coupon | Two checkouts attempt the final redemption concurrently. At most one succeeds in committing the coupon redemption; the other must recalculate and obtain acceptance before charging a changed total. |
| IT-12 | Client-tampered price, VAT or total | Client submits net 1 or VAT 0 for an authoritative 100 net standard-rated product. Server derives amounts from trusted pricing/tax configuration, not the client total; no undercharge or false invoice is committed. |
| IT-13 | Stale quote before capture | Change price, quantity, discount eligibility or charge configuration after quote approval. Compare quote/cart/policy versions and reject stale capture or obtain explicit acceptance of a new quote. |
| IT-14 | Accepted gross amount is protected | Run R-18, R-19, R-22, R-23, R-24 and R-26 through payment capture. Each quote mismatch must block capture unless a separately approved and logged reconciliation policy produces the accepted payable. Never auto-fill a rounding field to conceal the mismatch. |
| IT-15 | Cart edits invalidate calculations | After adding/removing an item or changing quantity, recompute eligible bases, percentage fees, discount allocations and tax buckets. Do not reuse stale cached totals. |
| IT-16 | Invoice is an immutable snapshot | After invoice issuance, change catalog prices, coupon definitions and service-fee rates. The saved invoice retains its original amounts, allocations and policy version; corrections use the appropriate adjustment document. |
| IT-17 | ZATCA category and total rules | Serialize golden calculations and validate line/allowance/charge totals, category/rate grouping, reason codes, tax and payable equations against the current official SDK/sandbox. S, Z, E and O require their own rules; an O breakdown with non-O document allowances needs explicit rejection/restructuring under the applicable rules. |
| IT-18 | No duplicate order discount in XML | Using O-01: invoice lines remain 100 and 200, document allowance is 30, tax-exclusive total is 270. Do not write lines as 90 and 180 AND subtract a document allowance of 30 again. |
| IT-19 | Prepayment document handling | P-01 proves due = 115 - 30 = 85 only. A real advance-payment workflow must also supply the applicable prepayment invoice references and VAT adjustment data. Do not confuse a current split-payment receipt with an advance-payment invoice. |
| IT-20 | Post-sale discount or cancellation | A rebate issued after the original invoice must not edit the issued invoice in place. Test the applicable credit-note/adjustment workflow and the resulting net/VAT reversal. |
| IT-21 | Free goods and deemed supplies | A-14 and D-07 are not blanket tax exemptions. For a free supply that legally triggers a deemed supply, route to the dedicated tax-document treatment rather than assuming payable zero implies VAT zero. |
| IT-22 | Bundle and modifier normalization | A taxable parent 40 plus taxable extra 10 is net 50; 10% eligible bundle discount produces net 45, VAT 6.75, total 51.75. A separately classified modifier must retain its own VAT classification and discount eligibility instead of blindly inheriting the parent. |
| IT-23 | Threshold and maximum-discount boundaries | For a configured coupon requiring eligible net spend >=100 after item discounts, test 99.99, 100.00 and 100.01; apply only on the latter two. Separately test maximum savings immediately below, at and above the cap. Freeze whether service charges count toward the threshold. |
| IT-24 | Mutation and fault injection | Intentionally remove the VAT on fees, change HALF_UP to truncation, allocate a residual by array index, apply a coupon twice, treat gross discount as net, remove quantity multiplication, or use sum-of-rounded-line-VAT. The appropriate golden/invariant tests must fail. Inject persistence/capture timeouts and ensure reconciliation can detect and recover orphaned financial events. |

## Core accounting assertions

```text
sum(invoiceLineNet) = lineNetTotal
lineNetTotal - documentDiscountNet + documentChargeNet = taxExclusive
VAT per category = HALF_UP(categoryNet * rate / 100, 2)
sum(categoryVAT) = invoiceVAT
taxExclusive + invoiceVAT = taxInclusive
taxInclusive - prepaid + payableRounding = payable
```

The invoice-total and VAT-category equations correspond to the official ZATCA XML standard, sections 9.6 and 10 and rules BR-CO-10 through BR-CO-17. Source details are in `README.md`. The adjustment order, allocation tie-break and service-charge calculation bases are the declared reference profile, not universal tax law.

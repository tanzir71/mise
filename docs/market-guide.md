# Choose a market

Select your country in step two of setup. Each choice shows the shop currency, a sample amount in the local grouping and common payment and delivery names. The sample is a formatting example. Mise never converts amounts between currencies.

| Market | Example | Local setup |
| --- | --- | --- |
| Bangladesh | ৳1,84,300 | Dhaka, Bangla and English customer messages |
| Indonesia | Rp1.843.000 | Jakarta, Pontianak, Makassar or Jayapura, according to the device |
| India | ₹1,84,300 | Kolkata time, lakh grouping and Hindi sample text |
| Kenya | KSh184,300 | Nairobi, Kiswahili sample text and M-Pesa |
| Other | $1,843 | UTC, cash and an international phone number |

Open **Settings → Market and language → Market details** to review the phone and address formats, payment choices, tax label, sample item, scan prompt, delivery services, couriers, marketplaces and seasonal planning examples. These are the handover’s suggested defaults. Each shop decides which services to use and configures them separately. No external account is connected by choosing a country.

Mise stores amounts as integer minor units and phone numbers in international format. The phone and amount parsers understand Bangla and Devanagari numerals. Bengali, including the taka sign, uses Hind Siliguri. The app bundles the [Hind Devanagari font](https://fontsource.org/fonts/hind/install) for Hindi labels. Both scripts are available offline after the first load.

Customer message language is separate from the language of the app. Choose the [Bangla interface](interface-language.md) for this device independently. Market and language acceptance checks remain pending.

[Local verification](market-guide-verification.json) covers all five setup choices, offline settings, local fonts and accessible layouts on both hosting paths.

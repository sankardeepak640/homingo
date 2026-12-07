# ShareEnergy.Co — Government Electricity Bill Automation

A software-only prototype demonstrating consumer record management, meter-reading imports,
configurable bill calculation, printable bills, CSV exports, and an administrative audit log.

## Important scope note

This is a demonstration prototype. It is **not connected to TANGEDCO/TNPDCL or any government
database**, does not collect real payments, and does not issue legally valid electricity bills.
The default tariff values are illustrative placeholders. Replace them only with verified,
authorised tariff rules before any real-world use.

## Requirements

- Node.js 18 or newer
- VS Code (or another code editor)

## Run locally

1. Extract this folder.
2. Open the folder in VS Code.
3. Open Terminal → New Terminal.
4. Run:

   ```bash
   npm install
   npm start
   ```

5. Open http://localhost:3000

The app creates `data/db.json` automatically and stores records locally.

## CSV import format

The meter-reading import accepts these column names (header row required):

```csv
consumerId,readingDate,previousReading,currentReading
C1001,2026-12-01,1200,1350
C1002,2026-12-01,850,940
```

Consumer import accepts:

```csv
consumerId,name,address,category,mobile
C1001,Sample Consumer,12 Demo Street,DOMESTIC,9000000000
```

Use fictional data for demonstrations. Do not upload real consumer personal data to a public
repository.

## Features

- Dashboard summary
- Add and search consumer records
- Import consumers and meter readings using CSV
- Validate duplicate and invalid readings
- Generate bills using configurable slab rates
- Mark prototype bills as paid (simulation only)
- Print individual bills
- Export bills and consumers as CSV
- Audit log of important actions

## Tariff configuration

The default tariff is deliberately illustrative and editable from the Tariff Settings panel.
It is not represented as an official current Tamil Nadu tariff. The calculation is a simple
slab-based demo and does not model every real-world tariff component, subsidy, tax, fixed charge,
or billing rule.

## Government data integration

The app is structured so an authorised API integration can be added later. Before connecting
to any government system, obtain official API documentation, credentials, permission, and
approved security requirements. Never scrape or bypass access controls.

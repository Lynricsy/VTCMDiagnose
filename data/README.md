# Public Dataset

This directory contains the public dataset released with the paper.

## Files

- `public_dataset.json`: 160 de-identified TCM electronic medical record sample cases.

## Format

`public_dataset.json` is a JSON array. Each item contains the following fields:

- `id`: case identifier.
- `gender`: patient gender.
- `age`: patient age.
- `condition`: original case description.
- `condition_analysis`: syndrome analysis for the case.
- `syndrome`: target syndrome label.
- `prescriptions`: prescription text associated with the case.
- `clinical_features`: extracted symptom and sign list.

## Notes

- The records remain in Chinese to preserve the original clinical expressions and syndrome terminology.
- All cases in this public subset are de-identified.

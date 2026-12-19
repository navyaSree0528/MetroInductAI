"""Bounded, dependency-free UTF-8 CSV loading."""

import csv
from io import StringIO

from metroinduct_ml.data.contracts import CsvDocument, CsvInputError, CsvRowLimitError


def load_csv_text(csv_text: str, max_rows: int) -> CsvDocument:
    """Read a UTF-8-decoded CSV table; callers enforce the byte upload limit."""
    if max_rows < 1:
        raise ValueError("max_rows must be positive")
    try:
        reader = csv.reader(StringIO(csv_text, newline=""), strict=True)
        try:
            raw_headers = next(reader)
        except StopIteration:
            raise CsvInputError("CSV is empty or contains only blank lines.") from None

        headers = tuple(header.strip() for header in raw_headers)
        if not headers or not any(headers):
            raise CsvInputError("CSV is empty or contains only blank lines.")
        if any(not header for header in headers):
            raise CsvInputError("CSV contains a blank header; every column must have a name.")
        if len(set(headers)) != len(headers):
            raise CsvInputError("CSV contains duplicate header names; column mapping would be ambiguous.")

        rows: list[tuple[str, ...]] = []
        for row in reader:
            if not row or not any(value.strip() for value in row):
                continue
            if len(rows) >= max_rows:
                raise CsvRowLimitError(f"CSV exceeds the configured limit of {max_rows} data rows.")
            rows.append(tuple(row))
        return CsvDocument(headers=headers, rows=tuple(rows))
    except csv.Error as error:
        raise CsvInputError(f"Malformed CSV: {error}") from error

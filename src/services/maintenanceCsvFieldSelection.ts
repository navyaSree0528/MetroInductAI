export type MaintenanceCsvFieldSelection = Record<string, boolean>;

export const getMaintenanceCsvFieldSelectionKey = (trainId: string, field: string): string =>
  `${trainId}:${field}`;

export const updateMaintenanceCsvFieldSelection = (
  previous: MaintenanceCsvFieldSelection,
  trainId: string,
  field: string,
  accepted: boolean,
): MaintenanceCsvFieldSelection => ({
  ...previous,
  [getMaintenanceCsvFieldSelectionKey(trainId, field)]: accepted,
});

export const isMaintenanceCsvFieldAccepted = (
  selection: MaintenanceCsvFieldSelection,
  trainId: string,
  field: string,
): boolean => selection[getMaintenanceCsvFieldSelectionKey(trainId, field)] === true;

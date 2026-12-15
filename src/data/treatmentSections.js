export function buildTreatmentData(treatmentSections) {
  const cleanedSections = treatmentSections.map((sec) => {
    const validMedicines = (sec.medicines || [])
      .map((row) => ({
        medicine: String(row.medicine ?? '').trim(),
        dose: String(row.dose ?? '').trim(),
        timing: String(row.timing ?? '').trim(),
      }))
      .filter((row) => row.medicine);
    return {
      ...sec,
      service: sec.service || 'Consultation',
      goal: sec.goal?.trim() || '',
      duration: sec.duration || '30 days',
      status: sec.status || 'Active',
      medicines: validMedicines,
      medicine: validMedicines.map((m) => m.medicine).join(', '),
      dose: validMedicines.map((m) => m.dose).join(', '),
      timing: validMedicines.map((m) => m.timing).join(', '),
    };
  }).filter(section => section.goal || section.medicines.length);
  if (!cleanedSections.length) return null;

  const primarySection = cleanedSections[0];
  const allMedicines = cleanedSections.flatMap((s) => s.medicines);
  return {
    ...primarySection,
    sections: cleanedSections,
    medicines: allMedicines,
    medicine: allMedicines.map((m) => m.medicine).join(', '),
    dose: allMedicines.map((m) => m.dose).join(', '),
    timing: allMedicines.map((m) => m.timing).join(', '),
  };
}

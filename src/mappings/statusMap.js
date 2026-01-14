// Map Primus webhook payloads → CW actions
// Adjust based on actual Primus schema (status codes, references, etc.)


export function mapPrimusEventToCW(event) {
// Example assumes event like:
// { eventId, type: 'STATUS', code: 'POD_UPLOADED', hawb: '0123456789', orgCode: 'DR7MIAPRD', tsUtc, location, note, doc: { fileName, mimeType, base64 } }


if (event.type === 'STATUS' && event.code === 'POD_UPLOADED' && event.doc) {
return {
type: 'doc',
payload: {
shipmentReference: event.hawb,
referenceType: 'WayBillNumber',
organizationCode: event.orgCode,
fileName: event.doc.fileName,
mimeType: event.doc.mimeType,
base64Data: event.doc.base64
}
};
}


if (event.type === 'STATUS' && event.code === 'DEPARTED') {
return {
type: 'tracking',
payload: {
shipmentReference: event.hawb,
referenceType: 'WayBillNumber',
organizationCode: event.orgCode,
eventCode: 'DEP',
eventDateUtc: event.tsUtc,
locationCode: event.location,
freeText: event.note
}
};
}


// Default: no action
return null;
}
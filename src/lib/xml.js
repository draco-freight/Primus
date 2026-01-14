import { XMLBuilder } from 'fast-xml-parser';
function ueHeader() {
return {
UniversalInterchange: {
'@_version': '1.0',
'@_xmlns': 'http://www.cargowise.com/Schemas/Universal/2011/11',
Header: {
SenderID: process.env.CW_SENDER_ID,
RecipientID: process.env.CW_RECIPIENT_ID,
UniversalUniqueID: Date.now().toString(),
DateTime: new Date().toISOString()
},
Body: {}
}
};
}


export function buildUniversalEventXML({ dataTarget, shipmentReference, referenceType, organizationCode, eventCode, eventDateUtc, locationCode, freeText, doc }) {
const root = ueHeader();
const evt = {
UniversalEvent: {
DataContext: {
DataTargetCollection: {
DataTarget: [{ '@_type': dataTarget }]
},
Company: {
EnterpriseID: process.env.CW_ENTERPRISE_ID,
ServerID: process.env.CW_SERVER_ID,
Company: process.env.CW_COMPANY_CODE,
DataProvider: process.env.CW_DATAPROVIDER
}
},
Event: {
EventTime: eventDateUtc || new Date().toISOString(),
EventType: eventCode || undefined,
EventLocation: locationCode || undefined,
EventReferenceCollection: {
EventReference: [{
'@_type': referenceType || 'WayBillNumber',
'#text': shipmentReference
}, organizationCode ? {
'@_type': 'SendingForwarder',
'#text': organizationCode
} : undefined].filter(Boolean)
},
FreeText: freeText || undefined,
DocumentList: doc ? {
Document: [{
FileName: doc.fileName,
FileType: doc.mimeType,
ImageData: {
'#text': wrapBase64(doc.base64Data)
}
}]
} : undefined
}
}
};


root.UniversalInterchange.Body = evt;
const xmlStr = builder.build(root);
return xmlStr;
}


export function wrapSoapEnvelope(innerXml) {
return `<?xml version="1.0" encoding="utf-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/">
<s:Body>
<SubmitUniversalInterchange xmlns="http://www.cargowise.com/Schemas/Universal/2011/11">
<universalInterchange><![CDATA[${innerXml}]]></universalInterchange>
</SubmitUniversalInterchange>
</s:Body>
</s:Envelope>`;
}


// Optional: line-wrap to avoid WCF MaxBytesPerRead issues (76/80 chars)
export function wrapBase64(b64) {
if (!b64) return '';
return b64.replace(/(.{76})/g, '$1\n');
}
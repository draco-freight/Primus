import axios from 'axios';
import { buildUniversalEventXML, wrapSoapEnvelope } from '../lib/xml.js';


const http = axios.create({
timeout: Number(process.env.HTTP_TIMEOUT_MS || 20000)
});


export async function sendCWTrackingEvent({ shipmentReference, referenceType = 'WayBillNumber', organizationCode, eventCode, eventDateUtc, locationCode, freeText }) {
const xml = buildUniversalEventXML({
dataTarget: 'Tracking',
shipmentReference,
referenceType,
organizationCode,
eventCode,
eventDateUtc,
locationCode,
freeText
});
const soap = wrapSoapEnvelope(xml);
return callEAdaptor(soap);
}


export async function sendCWDoc({ shipmentReference, referenceType = 'WayBillNumber', organizationCode, fileName, mimeType, base64Data }) {
const xml = buildUniversalEventXML({
dataTarget: 'DocManager',
shipmentReference,
referenceType,
organizationCode,
doc: { fileName, mimeType, base64Data }
});
const soap = wrapSoapEnvelope(xml);
return callEAdaptor(soap);
}


async function callEAdaptor(soapXml) {
const url = process.env.CW_EADAPTOR_URL;
const { data } = await http.post(url, soapXml, {
headers: { 'Content-Type': 'text/xml; charset=utf-8' }
});
return data;
}
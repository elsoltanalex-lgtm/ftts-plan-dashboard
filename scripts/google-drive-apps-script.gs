// Deploy on https://script.google.com under the Google account owning folder 1WB6Pms2_p2d29NwIDes8xMX5qSze3TBt
// Deploy -> New deployment -> Type: Web app -> Execute as: Me -> Who has access: Anyone

function doPost(e) {
  try {
    var payload = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var expectedSecret = PropertiesService.getScriptProperties().getProperty('BRIDGE_SECRET') || '';
    if (expectedSecret && payload.secret !== expectedSecret) {
      return ContentService.createTextOutput(
        JSON.stringify({ success: false, code: 'unauthorized', error: 'Invalid bridge secret.' })
      ).setMimeType(ContentService.MimeType.JSON);
    }

    var folderId = payload.folderId || '1WB6Pms2_p2d29NwIDes8xMX5qSze3TBt';
    var folder = DriveApp.getFolderById(folderId);
    var bytes = Utilities.base64Decode(payload.base64 || '');
    var blob = Utilities.newBlob(
      bytes,
      payload.mimeType || 'application/pdf',
      payload.fileName || ('ftts_' + Date.now() + '.pdf')
    );

    var file = folder.createFile(blob);
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    var fileId = file.getId();

    return ContentService.createTextOutput(
      JSON.stringify({
        success: true,
        fileId: fileId,
        name: file.getName(),
        mimeType: file.getMimeType(),
        webViewLink: 'https://drive.google.com/file/d/' + fileId + '/view?usp=drivesdk',
        webContentLink: 'https://drive.google.com/uc?export=download&id=' + fileId,
      })
    ).setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(
      JSON.stringify({
        success: false,
        code: 'apps_script_error',
        error: String(err && err.message ? err.message : err),
      })
    ).setMimeType(ContentService.MimeType.JSON);
  }
}

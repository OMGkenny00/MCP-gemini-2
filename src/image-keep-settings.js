/* Per-chat image retention preference migrated from OLDAichat.zip. */
(function () {
  "use strict";
  if (window.getCloudImageAutoKeepSetting) return;
  window.getCloudImageAutoKeepSetting = async function () {
    try { return (await window.db.misc.get("autoKeepImages"))?.value !== "no"; }
    catch (e) { return true; }
  };
  window.setCloudImageAutoKeepSetting = async function (enabled) {
    await window.db.misc.put({ key: "autoKeepImages", value: enabled ? "yes" : "no" });
    return !!enabled;
  };
  window.toggleCloudImageAutoKeepSetting = async function () {
    var next = !(await window.getCloudImageAutoKeepSetting());
    await window.setCloudImageAutoKeepSetting(next);
    if (window.showTopNotification) (window.waV29Toast || window.showTopNotification)(next ? "Auto-keep is on. New generated images will be saved automatically." : "Auto-keep is off.");
    return next;
  };
})();

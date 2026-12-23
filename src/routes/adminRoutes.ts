import { requireMaintenancePin } from "../middleware/requireMaintenancePin.ts";
import fs from "node:fs/promises";
import path from "node:path";
import Database from "better-sqlite3";
import { dataDirectory } from "../config/storagePaths.ts";
import { resetFactoryData, resetHrData, getDbResetEpoch } from "../db/database.ts";
import {
  clearAllCloudData,
  clearHrCloudData,
  purgeNonCoreUserProfilesAll,
} from "../db/cloudSync.ts";
import { Router } from "express";
import db from "../db/database.ts";
import { requireRole, getActor } from "../middleware/auth.ts";
import { cacheService } from "../services/cacheService.ts";
import { logAudit } from "../utils/audit.ts";
import bcrypt from "bcrypt";
import crypto from "crypto";

export const router = Router();

    let maintenanceInProgress = false;

    async function backupBeforeMaintenance(): Promise<void> {
      const prefix = path.join(dataDirectory, "backup-before-maintenance-");
      const directory = await fs.mkdtemp(prefix);
      for (const [sourcePath, filename] of [
        [process.env.DB_PATH || path.join(dataDirectory, "erp.db"), "erp.db"],
        [path.join(dataDirectory, "hr_attendance.db"), "hr_attendance.db"],
      ]) {
        const file = path.join(directory, filename);
        const source = new Database(sourcePath, { readonly: true, fileMustExist: true });
        try {
          await source.backup(file);
        } finally {
          source.close();
        }
        const backup = new Database(file, { readonly: true, fileMustExist: true });
        try {
          if (backup.pragma("quick_check", { simple: true }) !== "ok") {
            throw new Error("Maintenance backup could not be verified.");
          }
        } finally {
          backup.close();
        }
      }
    }

    router.post("/api/admin/reset-factory", requireRole(["FC"]), requireMaintenancePin, async (req, res) => {
      if (req.body?.confirm !== "RESET_FACTORY") {
        return res.status(400).json({ error: "Konfirmasi reset pabrik diperlukan." });
      }
      if (maintenanceInProgress) return res.status(409).json({ error: "System maintenance is already running." });
      maintenanceInProgress = true;
      try {
        await backupBeforeMaintenance();
        resetFactoryData();
        cacheService.clear();
        await clearAllCloudData();
        res.json({
          success: true,
          dbResetEpoch: getDbResetEpoch(),
          message:
            "System reset to factory defaults successfully. Please logout and login again.",
        });
      } catch (error) {
        console.error("Factory Reset Error:", error);
        res.status(500).json({ error: "Failed to perform factory reset" });
      } finally {
        maintenanceInProgress = false;
      }
    });

    router.post("/api/admin/purge-non-core-users", requireRole(["FC"]), requireMaintenancePin, async (req, res) => {
      if (req.body?.confirm !== "PURGE_NON_CORE_USERS") {
        return res.status(400).json({ error: "Konfirmasi pembersihan akun diperlukan." });
      }
      if (maintenanceInProgress) return res.status(409).json({ error: "System maintenance is already running." });
      maintenanceInProgress = true;
      try {
        await backupBeforeMaintenance();
        const result = await purgeNonCoreUserProfilesAll(getActor(req));
        cacheService.clear();
        logAudit(
          getActor(req),
          "PURGE_NON_CORE_USER_PROFILES",
          "SYSTEM",
          "USERS",
          `Purged non-core/manpower/tester user profiles locally and from Cloud SSOT (remaining: ${result.remainingLocalUsers.map((u) => u.username).join(", ")})`,
        );
        res.json({
          success: true,
          ...result,
        });
      } catch (error: any) {
        console.error("Purge Non-Core Users Error:", error);
        res.status(500).json({ error: error?.message || "Failed to purge user profiles" });
      } finally {
        maintenanceInProgress = false;
      }
    });

    router.post("/api/admin/reset-hris", requireRole(["FC", "HR"]), requireMaintenancePin, async (req, res) => {
      if (req.body?.confirm !== "RESET_HRIS") {
        return res.status(400).json({ error: "Konfirmasi reset HRIS diperlukan." });
      }
      if (maintenanceInProgress) return res.status(409).json({ error: "System maintenance is already running." });
      maintenanceInProgress = true;
      try {
        await backupBeforeMaintenance();
        resetHrData();
        cacheService.clear();
        await clearHrCloudData();
        try {
          db.prepare(
            `
            INSERT INTO audit_trail (id, user_email, action, resource_type, resource_id, details)
            VALUES (?, ?, ?, ?, ?, ?)
          `,
          ).run(
            `AUDIT-${Date.now()}`,
            getActor(req),
            "DATABASE_RESET_HRIS",
            "SYSTEM",
            "ALL",
            "HRIS and Human Resource data was reset to factory defaults",
          );
        } catch (audErr) {
          console.error("Failed to log audit for resetHrData:", audErr);
        }
        res.json({
          success: true,
          dbResetEpoch: getDbResetEpoch(),
          message:
            "HRIS and Human Resource pages have been reset to factory defaults successfully.",
        });
      } catch (error) {
        console.error("HRIS Reset Error:", error);
        res
          .status(500)
          .json({
            error: "Failed to perform HRIS and Human Resource data reset",
          });
      } finally {
        maintenanceInProgress = false;
      }
    });


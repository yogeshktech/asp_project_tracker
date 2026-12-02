using Microsoft.EntityFrameworkCore;
using project_tracker_madhu.DatabaseLayer.Context;
using project_tracker_madhu.Models.Entities;

namespace project_tracker_madhu.DatabaseLayer.Closure;

public interface IClosureRepository
{
    Task<Inventory> AddInventoryAsync(Inventory inventory);
    Task<Inventory?> GetInventoryItemAsync(long id);
    Task UpdateInventoryAsync(Inventory inventory);
    Task<List<Inventory>> GetInventoryAsync(long projectId);
    Task<ProjectCompletionReport?> GetCompletionAsync(long projectId);
    Task<bool> HasUploadedClosureDocumentAsync(long projectId, string filePath);
    Task<ProjectCompletionReport> UpsertCompletionAsync(ProjectCompletionReport report);
    Task SetProjectStatusAsync(long projectId, string status);
    Task<BoqItem?> FindLatestBoqLineAsync(long projectId, long? itemId, string? description);
}

public class ClosureRepository : IClosureRepository
{
    private readonly AppDbContext _db;
    public ClosureRepository(AppDbContext db) => _db = db;

    public async Task<Inventory> AddInventoryAsync(Inventory inventory)
    {
        _db.Inventories.Add(inventory);
        await _db.SaveChangesAsync();
        return inventory;
    }

    public Task<List<Inventory>> GetInventoryAsync(long projectId) =>
        _db.Inventories.Include(i => i.Item).Where(i => i.ProjectId == projectId).AsNoTracking().ToListAsync();

    public Task<Inventory?> GetInventoryItemAsync(long id) => _db.Inventories.FirstOrDefaultAsync(i => i.Id == id);

    public async Task UpdateInventoryAsync(Inventory inventory)
    {
        _db.Inventories.Update(inventory);
        await _db.SaveChangesAsync();
    }

    public Task<ProjectCompletionReport?> GetCompletionAsync(long projectId) =>
        _db.ProjectCompletionReports.FirstOrDefaultAsync(r => r.ProjectId == projectId);

    public Task<bool> HasUploadedClosureDocumentAsync(long projectId, string filePath) =>
        _db.FileRecords.AnyAsync(f => f.Module == "Closure" && f.RelatedId == projectId && f.FilePath == filePath);

    public async Task<ProjectCompletionReport> UpsertCompletionAsync(ProjectCompletionReport report)
    {
        var existing = await GetCompletionAsync(report.ProjectId);
        if (existing == null)
        {
            _db.ProjectCompletionReports.Add(report);
            await _db.SaveChangesAsync();
            return report;
        }

        existing.HandoverNotes = report.HandoverNotes;
        existing.SignedDocumentPath = report.SignedDocumentPath;
        existing.IsMandatoryComplete = report.IsMandatoryComplete;
        existing.ClosedBy = report.ClosedBy;
        existing.ClosedAt = report.ClosedAt;
        await _db.SaveChangesAsync();
        return existing;
    }

    /// <summary>
    /// Finds the BOQ line (latest version of each BOQ in the project and its sub-projects) that an inventory
    /// record belongs to, matched by Item Master id or by description / item name — same rule as the Inventory page.
    /// </summary>
    public async Task<BoqItem?> FindLatestBoqLineAsync(long projectId, long? itemId, string? description)
    {
        var projects = await _db.Projects.AsNoTracking().Select(p => new { p.Id, p.ParentProjectId }).ToListAsync();
        var scope = new HashSet<long> { projectId };
        bool grew = true;
        while (grew)
        {
            grew = false;
            foreach (var p in projects)
                if (p.ParentProjectId.HasValue && scope.Contains(p.ParentProjectId.Value) && scope.Add(p.Id)) grew = true;
        }

        var latestVersionIds = await _db.BoqVersions.AsNoTracking()
            .Where(v => scope.Contains(v.Boq.ProjectId))
            .GroupBy(v => v.BoqId)
            .Select(g => g.OrderByDescending(v => v.VersionNo).Select(v => v.Id).First())
            .ToListAsync();
        if (latestVersionIds.Count == 0) return null;

        var lines = await _db.BoqItems.AsNoTracking().Include(i => i.Item)
            .Where(i => latestVersionIds.Contains(i.BoqVersionId))
            .ToListAsync();

        var key = (description ?? string.Empty).Trim().ToLowerInvariant();
        static string Norm(string? s) => (s ?? string.Empty).Trim().ToLowerInvariant();
        return lines.FirstOrDefault(l => itemId.HasValue && l.ItemId == itemId)
            ?? (key.Length == 0 ? null : lines.FirstOrDefault(l =>
                Norm(l.Description) == key || Norm(l.ItemName) == key || Norm(l.Item?.Name) == key));
    }

    public async Task SetProjectStatusAsync(long projectId, string status)
    {
        var project = await _db.Projects.FindAsync(projectId);
        if (project == null) return;
        project.Status = status;
        project.UpdatedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync();
    }
}

using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using project_tracker_madhu.Common;
using project_tracker_madhu.DatabaseLayer.Context;
using project_tracker_madhu.Models.Entities;

namespace project_tracker_madhu.Controllers;

/// <summary>
/// Maps project BOQ lines to tasks: how much of each material a task is planned to use, and how much it has consumed.
/// Planners (Tasks edit/update rights) choose materials and planned quantities; the task assignee can record consumption.
/// </summary>
[ApiController]
[Authorize]
[Route("api/tasks")]
public sealed class TaskMaterialsController : ControllerBase
{
    private readonly AppDbContext _db;
    private readonly IPermissionService _permissions;
    private readonly IAuditService _audit;

    public TaskMaterialsController(AppDbContext db, IPermissionService permissions, IAuditService audit)
    {
        _db = db;
        _permissions = permissions;
        _audit = audit;
    }

    private long UserId => UserContext.GetUserId(User)!.Value;

    [HttpGet("{taskId:long}/materials")]
    public async Task<IActionResult> List(long taskId)
    {
        var task = await _db.Tasks.AsNoTracking().Where(t => t.Id == taskId)
            .Select(t => new { t.Id, t.ProjectId, t.AssignedTo }).FirstOrDefaultAsync();
        if (task == null) return NotFound(new { message = "Task not found." });
        if (!await _permissions.CanViewModuleAsync(UserId, task.ProjectId, "Tasks")) return Forbid();
        var canPlan = await CanPlanAsync(task.ProjectId);
        var canRecord = canPlan || await IsAssigneeAsync(task.Id, task.AssignedTo);
        var materials = await _db.TaskMaterials.AsNoTracking().Where(m => m.TaskId == taskId).OrderBy(m => m.BoqLineNo).ThenBy(m => m.Id).ToListAsync();
        var currency = await _db.Projects.AsNoTracking().Where(p => p.Id == task.ProjectId).Select(p => p.Currency).FirstOrDefaultAsync() ?? "USD";
        return Ok(new { taskId, task.ProjectId, currency, canPlan, canRecordConsumption = canRecord, materials });
    }

    /// <summary>Lines of the latest version of each BOQ in the project, with quantities already planned across all tasks.</summary>
    [HttpGet("material-options")]
    public async Task<IActionResult> Options([FromQuery] long projectId)
    {
        if (!await _permissions.CanViewModuleAsync(UserId, projectId, "Tasks")) return Forbid();
        var boqs = await _db.Boqs.AsNoTracking().Where(b => b.ProjectId == projectId)
            .Include(b => b.Versions).ThenInclude(v => v.Items).ToListAsync();
        var allocations = await _db.TaskMaterials.AsNoTracking().Where(m => m.ProjectId == projectId)
            .GroupBy(m => new { m.BoqId, m.BoqLineNo })
            .Select(g => new { g.Key.BoqId, g.Key.BoqLineNo, Planned = g.Sum(m => m.PlannedQuantity), Consumed = g.Sum(m => m.ConsumedQuantity) })
            .ToListAsync();
        var options = boqs.SelectMany(boq =>
        {
            var latest = boq.Versions.OrderByDescending(v => v.VersionNo).FirstOrDefault();
            if (latest == null) return Enumerable.Empty<object>();
            return latest.Items.OrderBy(i => i.LineNo).Select(item =>
            {
                var allocated = allocations.FirstOrDefault(a => a.BoqId == boq.Id && a.BoqLineNo == item.LineNo);
                return (object)new
                {
                    BoqId = boq.Id, BoqTitle = boq.Title, VersionNo = latest.VersionNo, BoqItemId = item.Id,
                    item.LineNo, item.DisplayLineNo, ItemName = ItemLabel(item), item.ItemCode, item.Unit, item.UnitPrice,
                    BoqQuantity = item.Quantity + item.AdditionalConsumption,
                    PlannedInTasks = allocated?.Planned ?? 0m, ConsumedInTasks = allocated?.Consumed ?? 0m
                };
            });
        });
        return Ok(options);
    }

    [HttpPut("{taskId:long}/materials")]
    public async Task<IActionResult> Save(long taskId, [FromBody] SaveTaskMaterialsRequest request)
    {
        var task = await _db.Tasks.AsNoTracking().Where(t => t.Id == taskId)
            .Select(t => new { t.Id, t.ProjectId, t.AssignedTo }).FirstOrDefaultAsync();
        if (task == null) return NotFound(new { message = "Task not found." });
        if (!await _permissions.CanViewModuleAsync(UserId, task.ProjectId, "Tasks")) return Forbid();
        var canPlan = await CanPlanAsync(task.ProjectId);
        if (!canPlan && !await IsAssigneeAsync(task.Id, task.AssignedTo)) return Forbid();

        var lines = request.Materials ?? new();
        foreach (var line in lines)
        {
            if (line.PlannedQuantity <= 0) return BadRequest(new { message = "Planned quantity must be greater than zero." });
            if (line.ConsumedQuantity < 0) return BadRequest(new { message = "Consumed quantity cannot be negative." });
            if (line.Remarks?.Length > 1000) return BadRequest(new { message = "Material remarks must be 1000 characters or fewer." });
        }

        var existing = await _db.TaskMaterials.Where(m => m.TaskId == taskId).ToListAsync();
        if (!canPlan)
        {
            // Assignees may only record consumption against the materials a planner mapped.
            var sameSet = lines.Count == existing.Count && lines.All(l => l.Id.HasValue && existing.Any(e => e.Id == l.Id.Value && e.PlannedQuantity == l.PlannedQuantity));
            if (!sameSet) return StatusCode(StatusCodes.Status403Forbidden, new { message = "Only planners can add or remove materials or change planned quantities. You can record consumed quantities." });
        }

        var now = DateTime.UtcNow;
        var keep = new HashSet<long>();
        foreach (var line in lines)
        {
            var record = line.Id.HasValue ? existing.FirstOrDefault(e => e.Id == line.Id.Value) : null;
            if (line.Id.HasValue && record == null) return BadRequest(new { message = "A material line was not found on this task. Reload and try again." });
            if (record == null)
            {
                if (!line.BoqItemId.HasValue) return BadRequest(new { message = "Choose a BOQ item for each new material." });
                var source = await _db.BoqItems.AsNoTracking()
                    .Where(i => i.Id == line.BoqItemId.Value && i.BoqVersion.Boq.ProjectId == task.ProjectId)
                    .Select(i => new { Item = i, i.BoqVersion.BoqId }).FirstOrDefaultAsync();
                if (source == null) return BadRequest(new { message = "The selected BOQ item does not belong to this project." });
                if (existing.Any(e => e.BoqId == source.BoqId && e.BoqLineNo == source.Item.LineNo) ||
                    _db.TaskMaterials.Local.Any(e => e.TaskId == taskId && e.Id == 0 && e.BoqId == source.BoqId && e.BoqLineNo == source.Item.LineNo))
                    return BadRequest(new { message = $"'{ItemLabel(source.Item)}' is already mapped to this task." });
                record = new TaskMaterial
                {
                    TaskId = taskId, ProjectId = task.ProjectId, BoqId = source.BoqId, BoqItemId = source.Item.Id,
                    BoqLineNo = source.Item.LineNo, ItemName = ItemLabel(source.Item), ItemCode = source.Item.ItemCode,
                    Unit = source.Item.Unit, UnitPrice = source.Item.UnitPrice, CreatedAt = now
                };
                _db.TaskMaterials.Add(record);
            }
            else keep.Add(record.Id);
            record.PlannedQuantity = line.PlannedQuantity;
            record.ConsumedQuantity = line.ConsumedQuantity;
            record.Remarks = string.IsNullOrWhiteSpace(line.Remarks) ? null : line.Remarks.Trim();
            record.UpdatedBy = UserId;
            if (record.Id != 0) record.UpdatedAt = now;
        }
        _db.TaskMaterials.RemoveRange(existing.Where(e => !keep.Contains(e.Id)));
        await _db.SaveChangesAsync();
        await _audit.LogAsync(UserId, "Update", "TaskMaterials", taskId, $"{lines.Count} material line(s)");
        return await List(taskId);
    }

    private async Task<bool> CanPlanAsync(long projectId) =>
        await _permissions.CanEditModuleAsync(UserId, projectId, "Tasks") || await _permissions.CanUpdateModuleAsync(UserId, projectId, "Tasks");

    private async Task<bool> IsAssigneeAsync(long taskId, long? assignedTo) =>
        assignedTo == UserId || await _db.SubTasks.AnyAsync(s => s.TaskId == taskId && s.AssignedTo == UserId);

    private static string ItemLabel(BoqItem item)
    {
        var label = item.ItemName ?? item.Description ?? item.ItemCode ?? $"BOQ line {item.LineNo}";
        return label.Length > 250 ? label[..250] : label;
    }
}

public sealed class SaveTaskMaterialsRequest
{
    public List<SaveTaskMaterialLine> Materials { get; set; } = new();
}

public sealed class SaveTaskMaterialLine
{
    /// <summary>Existing task material id; empty for a newly mapped BOQ line.</summary>
    public long? Id { get; set; }
    public long? BoqItemId { get; set; }
    public decimal PlannedQuantity { get; set; }
    public decimal ConsumedQuantity { get; set; }
    public string? Remarks { get; set; }
}

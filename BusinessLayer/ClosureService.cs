using project_tracker_madhu.Common;
using project_tracker_madhu.DatabaseLayer.Closure;
using project_tracker_madhu.Models.Entities;
using project_tracker_madhu.Models.Requests;

namespace project_tracker_madhu.BusinessLayer.Closure;

public interface IClosureService
{
    Task<Inventory> AddInventoryAsync(CreateInventoryRequest request, long? userId);
    Task<Inventory?> UpdateInventoryAsync(long id, CreateInventoryRequest request, long userId);
    Task<List<Inventory>> GetInventoryAsync(long projectId, long userId);
    Task<ProjectCompletionReport> CloseProjectAsync(ProjectClosureDto dto, long userId);
}

public class ClosureService : IClosureService
{
    private readonly IClosureRepository _repository;
    private readonly IPermissionService _permissions;
    private readonly IAuditService _audit;

    public ClosureService(IClosureRepository repository, IPermissionService permissions, IAuditService audit)
    {
        _repository = repository;
        _permissions = permissions;
        _audit = audit;
    }

    public async Task<Inventory> AddInventoryAsync(CreateInventoryRequest request, long? userId)
    {
        if (userId.HasValue && !await _permissions.CanEditModuleAsync(userId.Value, request.ProjectId, "Inventory"))
            throw new UnauthorizedAccessException("No permission.");
        if (string.IsNullOrWhiteSpace(request.Description))
            throw new InvalidOperationException("Inventory description is required. Enter 'No leftover inventory' with quantity 0 when applicable.");
        // Item, Ordered QTY and Total Amount are read-only on screen: take them from the BOQ, never from the request.
        var line = await _repository.FindLatestBoqLineAsync(request.ProjectId, request.ItemId, request.Description)
            ?? throw new InvalidOperationException("Select an item from this project's BOQ.");
        var orderQuantity = line.Quantity;
        ValidateRemaining(request.Quantity, orderQuantity);
        var inv = await _repository.AddInventoryAsync(new Inventory
        {
            ProjectId = request.ProjectId,
            ItemId = line.ItemId,
            Description = request.Description.Trim(),
            Quantity = request.Quantity,
            OrderQuantity = orderQuantity,
            TotalAmount = line.Amount,
            UnitId = request.UnitId,
            Remarks = request.Remarks,
            AttachmentPath = request.AttachmentPath,
            AttachmentName = request.AttachmentName,
            CreatedAt = DateTime.UtcNow
        });
        await _audit.LogAsync(userId, "Create", "Inventory", inv.Id);
        return inv;
    }

    public async Task<Inventory?> UpdateInventoryAsync(long id, CreateInventoryRequest request, long userId)
    {
        var inventory = await _repository.GetInventoryItemAsync(id);
        if (inventory == null) return null;
        await _permissions.EnsureModuleAsync(userId, inventory.ProjectId, "Inventory", "update");
        // Item, Ordered QTY and Total Amount are read-only: keep the stored values and ignore what the request sends.
        // Older records saved without them are filled from the BOQ once.
        if (inventory.OrderQuantity == null || inventory.TotalAmount == null)
        {
            var line = await _repository.FindLatestBoqLineAsync(inventory.ProjectId, inventory.ItemId, inventory.Description);
            if (line != null)
            {
                inventory.OrderQuantity ??= line.Quantity;
                inventory.TotalAmount ??= line.Amount;
            }
        }
        ValidateRemaining(request.Quantity, inventory.OrderQuantity);
        inventory.Quantity = request.Quantity;
        inventory.Remarks = request.Remarks;
        inventory.AttachmentPath = request.AttachmentPath;
        inventory.AttachmentName = request.AttachmentName;
        await _repository.UpdateInventoryAsync(inventory);
        await _audit.LogAsync(userId, "Update", "Inventory", inventory.Id);
        return inventory;
    }

    // Remaining = Ordered - Used, so it must stay between 0 and the ordered quantity.
    private static void ValidateRemaining(decimal remaining, decimal? orderQuantity)
    {
        if (remaining < 0) throw new InvalidOperationException("Used quantity cannot be more than the ordered quantity.");
        if (orderQuantity.HasValue && remaining > orderQuantity.Value)
            throw new InvalidOperationException("Used quantity cannot be negative.");
    }

    public async Task<List<Inventory>> GetInventoryAsync(long projectId, long userId)
    {
        await _permissions.EnsureModuleAsync(userId, projectId, "Inventory", "view");
        return await _repository.GetInventoryAsync(projectId);
    }

    public async Task<ProjectCompletionReport> CloseProjectAsync(ProjectClosureDto dto, long userId)
    {
        await _permissions.EnsureModuleAsync(userId, dto.ProjectId, "Closure", "update");
        if (!await _permissions.IsProjectManagerAsync(userId, dto.ProjectId))
            throw new UnauthorizedAccessException("Only Project Manager can close a project.");

        if (string.IsNullOrWhiteSpace(dto.SignedDocumentPath))
            throw new InvalidOperationException("Signed Project Completion Report is mandatory.");

        if (!await _repository.HasUploadedClosureDocumentAsync(dto.ProjectId, dto.SignedDocumentPath))
            throw new InvalidOperationException("Upload the signed completion report to this project's Closure files before closing.");

        if (!dto.IsMandatoryComplete)
            throw new InvalidOperationException("Handover / completion report must be marked complete.");

        var inventory = await _repository.GetInventoryAsync(dto.ProjectId);
        if (inventory.Count == 0)
            throw new InvalidOperationException("Leftover inventory must be updated before project closure.");

        var report = await _repository.UpsertCompletionAsync(new ProjectCompletionReport
        {
            ProjectId = dto.ProjectId,
            HandoverNotes = dto.HandoverNotes,
            SignedDocumentPath = dto.SignedDocumentPath,
            IsMandatoryComplete = true,
            ClosedBy = userId,
            ClosedAt = DateTime.UtcNow,
            CreatedAt = DateTime.UtcNow
        });

        await _repository.SetProjectStatusAsync(dto.ProjectId, "Closed");
        await _audit.LogAsync(userId, "Close", "Project", dto.ProjectId);
        return report;
    }
}

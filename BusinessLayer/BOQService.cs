using project_tracker_madhu.Common;
using project_tracker_madhu.DatabaseLayer.BoqModule;
using project_tracker_madhu.DatabaseLayer.Items;
using project_tracker_madhu.Models.Entities;
using project_tracker_madhu.Models.Requests;
using project_tracker_madhu.Models.Responses;
using project_tracker_madhu.DatabaseLayer.Context;
using Microsoft.EntityFrameworkCore;

namespace project_tracker_madhu.BusinessLayer.BoqModule;

public interface IBOQService
{
    Task<List<Boq>> GetByProjectAsync(long userId, long projectId);
    Task<Boq?> GetAsync(long id);
    Task<bool> DeleteAsync(long id, long userId);
    Task<Boq?> UpdateAsync(long id, UpdateBoqRequest request, long userId);
    Task<BOQValidationResultDto> ImportAsync(BOQImportDto dto, long? userId);
    Task<Boq> CreateFromMasterAsync(long projectId, List<BoqFromMasterLineRequest> lines, long? userId, long? boqId = null, string? revisionNotes = null, long? sourceVersionId = null);
    Task<BoqVersion> CreateRevisionAsync(long boqId, string? remarks, long userId, long? sourceVersionId = null);
    Task<BoqVersion?> UpdateRevisionRemarksAsync(long boqId, long versionId, string? remarks, long userId);
    Task<bool> DeleteVersionAsync(long boqId, long versionId, long userId);
    Task<BoqVersion?> SetCurrentBaselineAsync(long boqId, long versionId, long userId);
    Task<BoqItem?> UpdateRevisionItemAsync(long boqId, long versionId, long itemId, UpdateBoqVersionItemRequest request, long userId);
    Task<List<BoqItem>> UpdateRevisionItemsAsync(long boqId, long versionId, List<UpdateBoqRevisionLineRequest> lines, long userId);
    Task<bool> RemoveRevisionItemAsync(long boqId, long versionId, long itemId, long userId);
    Task<BoqCurrencyInfo?> GetCurrencyAsync(long projectId);
    Task<BoqCurrencyInfo> SetUsdExchangeRateAsync(long projectId, decimal? rate, long userId);
}

public sealed class BoqCurrencyInfo
{
    public long ProjectId { get; set; }
    public string Currency { get; set; } = "USD";
    /// <summary>Multiplier in effect (own or inherited from a parent project); 1 for USD projects; null when not set.</summary>
    public decimal? UsdExchangeRate { get; set; }
    public decimal? OwnUsdExchangeRate { get; set; }
    public long? RateInheritedFromProjectId { get; set; }
}

public class BOQService : IBOQService
{
    private readonly IBOQRepository _repository;
    private readonly IItemRepository _items;
    private readonly IAuditService _audit;
    private readonly IPermissionService _permissions;
    private readonly AppDbContext _db;

    public BOQService(IBOQRepository repository, IItemRepository items, IAuditService audit, IPermissionService permissions, AppDbContext db)
    {
        _repository = repository;
        _items = items;
        _audit = audit;
        _permissions = permissions;
        _db = db;
    }

    public async Task<List<Boq>> GetByProjectAsync(long userId, long projectId)
    {
        if (!await _permissions.CanViewModuleAsync(userId, projectId, "BOQ")) return new();
        return await _repository.GetByProjectAsync(projectId);
    }
    public Task<Boq?> GetAsync(long id) => _repository.GetAsync(id);

    public async Task<bool> DeleteAsync(long id, long userId)
    {
        if (!await _permissions.IsAdminAsync(userId))
            throw new UnauthorizedAccessException("Only Admin can delete a baseline BOQ.");
        var boq = await _repository.GetAsync(id);
        if (boq == null) return false;
        if (!boq.Versions.Any(v => v.IsCurrentBaseline))
            throw new InvalidOperationException("Only a BOQ with a current baseline can be deleted here.");
        await _repository.DeleteAsync(boq);
        await _audit.LogAsync(userId, "Delete", "BOQ", id, "Baseline BOQ and all versions deleted by Admin");
        return true;
    }

    private async Task<int> NextProjectBoqVersionAsync(long projectId) =>
        (await _db.Boqs.Where(b => b.ProjectId == projectId).MaxAsync(b => (int?)b.ProjectVersionNo) ?? 0) + 1;

    public async Task<Boq?> UpdateAsync(long id, UpdateBoqRequest request, long userId)
    {
        var boq = await _repository.GetAsync(id);
        if (boq == null) return null;
        await _permissions.EnsureModuleAsync(userId, boq.ProjectId, "BOQ", "update");
        var title = request.Title?.Trim() ?? string.Empty;
        var status = request.Status?.Trim() ?? string.Empty;
        var allowedStatuses = new[] { "Draft", "Imported", "Under Review", "Submitted", "Approved", "Rejected", "Completed", "Cancelled", "Baseline" };
        if (string.IsNullOrWhiteSpace(title)) throw new InvalidOperationException("BOQ title is required.");
        if (!allowedStatuses.Contains(status, StringComparer.OrdinalIgnoreCase))
            throw new InvalidOperationException("Choose a valid BOQ status.");
        var previousStatus = boq.Status;
        boq.Title = title;
        boq.Status = allowedStatuses.First(s => string.Equals(s, status, StringComparison.OrdinalIgnoreCase));
        boq.UpdatedAt = DateTime.UtcNow;
        await _repository.UpdateAsync(boq);
        if (!string.Equals(previousStatus, boq.Status, StringComparison.Ordinal))
        {
            var email = await _db.Users.AsNoTracking().Where(u => u.Id == userId).Select(u => u.Email).FirstOrDefaultAsync() ?? "Unknown";
            await _audit.LogAsync(userId, "StatusUpdate", "BOQStatus", id,
                $"Previous status: {previousStatus}; New status: {boq.Status}; Email: {email}");
        }
        return boq;
    }

    public async Task<BOQValidationResultDto> ImportAsync(BOQImportDto dto, long? userId)
    {
        if (userId.HasValue)
        {
            if (dto.Commit) await _permissions.EnsureActionAsync(userId.Value, dto.ProjectId, "BOQ", "import");
            else await _permissions.EnsureModuleAsync(userId.Value, dto.ProjectId, "BOQ", "view");
        }
        var result = new BOQValidationResultDto { TotalRows = dto.Lines.Count };

        for (var i = 0; i < dto.Lines.Count; i++)
        {
            var row = dto.Lines[i];
            var rowNo = row.LineNo ?? i + 1;

            foreach (var importError in (row.ImportErrors ?? new()).Distinct(StringComparer.OrdinalIgnoreCase))
            {
                var separator = importError.IndexOf(':');
                result.Errors.Add(new BOQValidationErrorDto
                {
                    Row = rowNo,
                    Field = separator > 0 ? importError[..separator] : "Row",
                    Message = separator > 0 ? importError[(separator + 1)..].Trim() : importError
                });
            }

            if (string.IsNullOrWhiteSpace(row.Description) && !row.ItemId.HasValue && string.IsNullOrWhiteSpace(row.ItemCode))
                result.Errors.Add(new BOQValidationErrorDto { Row = rowNo, Field = "Description", Message = "Description or item reference required." });

            if (row.Quantity <= 0)
                result.Errors.Add(new BOQValidationErrorDto { Row = rowNo, Field = "Quantity", Message = "Quantity must be greater than zero." });

            if (row.UnitPrice < 0)
                result.Errors.Add(new BOQValidationErrorDto { Row = rowNo, Field = "UnitPrice", Message = "Unit price cannot be negative." });

            if (row.AdditionalConsumption < 0)
                result.Errors.Add(new BOQValidationErrorDto { Row = rowNo, Field = "AdditionalConsumption", Message = "Additional consumption cannot be negative." });

            if (row.AdditionalConsumptionUnitPrice < 0)
                result.Errors.Add(new BOQValidationErrorDto { Row = rowNo, Field = "AdditionalConsumptionUnitPrice", Message = "Price for additional consumption cannot be negative." });

            if (row.TotalAmount.HasValue && row.TotalAmount.Value < 0)
                result.Errors.Add(new BOQValidationErrorDto { Row = rowNo, Field = "TotalAmount", Message = "Total amount cannot be negative." });

            if (string.IsNullOrWhiteSpace(row.Unit))
                result.Errors.Add(new BOQValidationErrorDto { Row = rowNo, Field = "Unit", Message = "Unit is required (for example: pcs, m, kg)." });

            decimal? calculatedAmount = null;
            try { calculatedAmount = row.Quantity * row.UnitPrice; }
            catch (OverflowException) { result.Errors.Add(new BOQValidationErrorDto { Row = rowNo, Field = "TotalAmount", Message = "Quantity × unit price exceeds the supported amount range." }); }
            if (row.TotalAmount.HasValue && row.TotalAmount.Value >= 0 && calculatedAmount.HasValue && row.Quantity > 0 && row.UnitPrice >= 0 &&
                Math.Abs(row.TotalAmount.Value - calculatedAmount.Value) > 0.01m)
                result.Errors.Add(new BOQValidationErrorDto { Row = rowNo, Field = "TotalAmount", Message = $"Total amount {row.TotalAmount.Value:0.##} does not match quantity × unit price ({calculatedAmount.Value:0.##})." });

        }

        var currency = await GetCurrencyAsync(dto.ProjectId) ?? throw new InvalidOperationException("Project not found.");
        var importCurrency = NormalizePriceCurrency(dto.PriceCurrency, currency.Currency);
        try { PriceConversion.For(importCurrency, currency); }
        catch (InvalidOperationException ex) { result.Errors.Add(new BOQValidationErrorDto { Row = 0, Field = "Currency", Message = ex.Message }); }

        result.ErrorCount = result.Errors.Count;
        result.IsValid = result.ErrorCount == 0;

        if (!dto.Commit || !result.IsValid)
            return result;
        var importConversion = PriceConversion.For(importCurrency, currency);

        var projectCenters = await _db.CostCenters.Where(c => c.ProjectId == dto.ProjectId).ToListAsync();
        var otherCenter = projectCenters.FirstOrDefault(c => c.Name == "Other");
        if (otherCenter == null)
        {
            otherCenter = new CostCenter { ProjectId = dto.ProjectId, Code = EntityCodes.Next(projectCenters.Select(c => c.Code), EntityCodes.CostCenter), Name = "Other", CreatedAt = DateTime.UtcNow };
            _db.CostCenters.Add(otherCenter);
            await _db.SaveChangesAsync();
        }
        foreach (var line in dto.Lines)
        {
            if (line.CostCenterId.HasValue && !projectCenters.Any(c => c.Id == line.CostCenterId.Value))
                result.Errors.Add(new BOQValidationErrorDto { Row = line.LineNo ?? 0, Field = "Cost Centre", Message = "Cost Centre does not belong to this project." });
            if (!line.CostCenterId.HasValue && !string.IsNullOrWhiteSpace(line.CostCenterName))
            {
                line.CostCenterId = projectCenters.FirstOrDefault(c => string.Equals(c.Name, line.CostCenterName.Trim(), StringComparison.OrdinalIgnoreCase))?.Id;
                if (!line.CostCenterId.HasValue)
                    result.Errors.Add(new BOQValidationErrorDto { Row = line.LineNo ?? 0, Field = "Cost Centre", Message = $"Cost Centre '{line.CostCenterName}' was not found in this project's Budget tab." });
            }
            line.CostCenterId ??= otherCenter.Id;
        }
        if (result.Errors.Count > 0) { result.ErrorCount = result.Errors.Count; result.IsValid = false; return result; }

        await using var transaction = await _db.Database.BeginTransactionAsync(System.Data.IsolationLevel.Serializable);
        Boq boq;
        BoqVersion version;
        List<BoqItem> lines;
        if (dto.BoqId.HasValue)
        {
            boq = await _repository.GetAsync(dto.BoqId.Value) ?? throw new InvalidOperationException("Target BOQ was not found.");
            if (boq.ProjectId != dto.ProjectId) throw new InvalidOperationException("Target BOQ does not belong to the selected project.");
            var source = dto.SourceVersionId.HasValue
                ? boq.Versions.FirstOrDefault(v => v.Id == dto.SourceVersionId.Value)
                : boq.Versions.OrderByDescending(v => v.VersionNo).FirstOrDefault();
            if (source == null) throw new InvalidOperationException(dto.SourceVersionId.HasValue ? "The selected BOQ version was not found." : "Target BOQ has no version to revise.");
            var nextVersionNo = boq.Versions.Max(v => v.VersionNo) + 1;
            version = await _repository.AddVersionAsync(new BoqVersion
            {
                BoqId = boq.Id, VersionNo = nextVersionNo, VersionLabel = NextBaselineVersionLabel(boq.Versions), IsCurrentBaseline = false,
                Remarks = string.IsNullOrWhiteSpace(dto.Remarks) ? "Imported revision" : dto.Remarks,
                CreatedBy = userId, CreatedAt = DateTime.UtcNow
            });
            lines = source.Items.Select(item => new BoqItem
            {
                BoqVersionId = version.Id, ItemId = item.ItemId, ItemCode = item.ItemCode, ItemName = item.ItemName,
                CostCenterId = item.CostCenterId,
                LineNo = item.LineNo, DisplayLineNo = item.DisplayLineNo, Description = item.Description,
                Quantity = item.Quantity, UnitPrice = item.UnitPrice, Amount = item.Amount,
                SourceCurrency = item.SourceCurrency, SourceUnitPrice = item.SourceUnitPrice, ExchangeRate = item.ExchangeRate,
                AdditionalConsumption = item.AdditionalConsumption, AdditionalConsumptionUnitPrice = item.AdditionalConsumptionUnitPrice,
                AdditionalConsumptionAmount = item.AdditionalConsumptionAmount, AllTotal = item.AllTotal, Unit = item.Unit,
                Brand = item.Brand, ImageUrl = item.ImageUrl, Remarks = item.Remarks,
                AttachmentPath = item.AttachmentPath, AttachmentName = item.AttachmentName
            }).ToList();
        }
        else
        {
            var projectVersionNo = await NextProjectBoqVersionAsync(dto.ProjectId);
            boq = await _repository.AddAsync(new Boq
            {
                ProjectId = dto.ProjectId, ProjectVersionNo = projectVersionNo, Title = dto.Title,
                Status = "Imported", CreatedBy = userId, CreatedAt = DateTime.UtcNow
            });
            version = await _repository.AddVersionAsync(new BoqVersion
            {
                BoqId = boq.Id, VersionNo = 1, VersionLabel = "1.0", IsCurrentBaseline = true, Remarks = dto.Remarks,
                CreatedBy = userId, CreatedAt = DateTime.UtcNow
            });
            lines = new List<BoqItem>();
        }

        foreach (var l in dto.Lines)
        {
            long? itemId = l.ItemId;
            Item? masterItem = itemId.HasValue ? await _items.GetAsync(itemId.Value) : null;
            if (!itemId.HasValue && !string.IsNullOrWhiteSpace(l.ItemCode))
            {
                masterItem = await _items.GetByCodeAsync(l.ItemCode);
                itemId = masterItem?.Id;
            }

            var importUnitPrice = importConversion.Convert(l.UnitPrice);
            var importAdditionalPrice = importConversion.Convert(l.AdditionalConsumptionUnitPrice);
            lines.Add(new BoqItem
            {
                BoqVersionId = version.Id,
                ItemId = itemId,
                CostCenterId = l.CostCenterId,
                ItemCode = masterItem?.ItemCode ?? l.ItemCode,
                ItemName = masterItem?.Name ?? l.Description,
                LineNo = dto.BoqId.HasValue ? lines.Count + 1 : l.LineNo ?? lines.Count + 1,
                DisplayLineNo = l.DisplayLineNo ?? (dto.BoqId.HasValue ? lines.Count + 1 : l.LineNo ?? lines.Count + 1).ToString(),
                Description = l.Description,
                Quantity = l.Quantity,
                UnitPrice = importUnitPrice,
                SourceCurrency = importConversion.SourceCurrency,
                SourceUnitPrice = importConversion.IsConverted ? l.UnitPrice : null,
                ExchangeRate = importConversion.Rate,
                Amount = l.Quantity * importUnitPrice,
                AdditionalConsumption = l.AdditionalConsumption,
                AdditionalConsumptionUnitPrice = importAdditionalPrice,
                AdditionalConsumptionAmount = l.AdditionalConsumption * importAdditionalPrice,
                AllTotal = (l.Quantity * importUnitPrice) + (l.AdditionalConsumption * importAdditionalPrice),
                Unit = l.Unit ?? masterItem?.Unit?.Name,
                Brand = l.Brand ?? masterItem?.Brand?.Name,
                ImageUrl = masterItem?.ImageUrl,
                Remarks = l.Remarks,
                AttachmentPath = l.AttachmentPath,
                AttachmentName = l.AttachmentName
            });
        }

        await _repository.AddItemsAsync(lines);
        await transaction.CommitAsync();
        await _audit.LogAsync(userId, "Import", "BOQ", boq.Id, $"{lines.Count} lines");
        result.CommittedBoq = await _repository.GetAsync(boq.Id);
        return result;
    }

    public async Task<Boq> CreateFromMasterAsync(long projectId, List<BoqFromMasterLineRequest> requestedLines, long? userId, long? boqId = null, string? revisionNotes = null, long? sourceVersionId = null)
    {
        if (userId.HasValue) await _permissions.EnsureModuleAsync(userId.Value, projectId, "BOQ", "edit");
        if (requestedLines.Count == 0) throw new InvalidOperationException("Select at least one Item Master item or add a custom item.");
        var otherCenter = await _db.CostCenters.FirstOrDefaultAsync(c => c.ProjectId == projectId && c.Name == "Other");
        if (otherCenter == null)
        {
            otherCenter = new CostCenter { ProjectId = projectId, Code = EntityCodes.Next((await _db.CostCenters.Select(c => c.Code).ToListAsync()), EntityCodes.CostCenter), Name = "Other", CreatedAt = DateTime.UtcNow };
            _db.CostCenters.Add(otherCenter);
            await _db.SaveChangesAsync();
        }
        var currency = await GetCurrencyAsync(projectId) ?? throw new InvalidOperationException("Project not found.");
        // Item is null for a custom line that the user typed in instead of picking from Item Master.
        var items = new List<(BoqFromMasterLineRequest Request, Item? Item, PriceConversion Conversion)>();
        foreach (var line in requestedLines)
        {
            var label = line.ItemId.HasValue ? $"item {line.ItemId}" : $"custom item '{line.ItemName?.Trim()}'";
            if (line.Quantity <= 0) throw new InvalidOperationException($"Quantity must be greater than zero for {label}.");
            if (line.AdditionalConsumption < 0) throw new InvalidOperationException($"Additional consumption cannot be negative for {label}.");
            if (line.AdditionalConsumptionUnitPrice < 0) throw new InvalidOperationException($"Additional consumption price cannot be negative for {label}.");
            Item? item = null;
            if (line.ItemId.HasValue)
                item = await _items.GetAsync(line.ItemId.Value) ?? throw new InvalidOperationException($"Item {line.ItemId} was not found in Item Master.");
            else
            {
                if (string.IsNullOrWhiteSpace(line.ItemName)) throw new InvalidOperationException("Item name is required for a custom item.");
                if (line.ItemName.Trim().Length > 250) throw new InvalidOperationException("Custom item name must be 250 characters or fewer.");
                if (string.IsNullOrWhiteSpace(line.Unit)) throw new InvalidOperationException($"Unit is required for {label}.");
                if (line.Unit.Trim().Length > 100) throw new InvalidOperationException($"Unit must be 100 characters or fewer for {label}.");
                if (line.Brand?.Trim().Length > 250) throw new InvalidOperationException($"Brand must be 250 characters or fewer for {label}.");
                if (line.UnitPrice < 0) throw new InvalidOperationException($"Purchase price cannot be negative for {label}.");
            }
            if (line.CostCenterId.HasValue && !await _db.CostCenters.AnyAsync(c => c.Id == line.CostCenterId.Value && c.ProjectId == projectId))
                throw new InvalidOperationException($"Cost Centre does not belong to this project for {label}.");
            var sourceCurrency = item != null
                ? NormalizePriceCurrency(item.Currency, currency.Currency)
                : NormalizePriceCurrency(line.PriceCurrency, currency.Currency);
            PriceConversion conversion;
            try { conversion = PriceConversion.For(sourceCurrency, currency); }
            catch (InvalidOperationException ex) { throw new InvalidOperationException($"{ex.Message} ({(item?.Name ?? line.ItemName?.Trim() ?? label)})"); }
            items.Add((line, item, conversion));
        }
        await using var transaction = await _db.Database.BeginTransactionAsync(System.Data.IsolationLevel.Serializable);
        Boq boq;
        BoqVersion version;
        var lines = new List<BoqItem>();
        if (boqId.HasValue)
        {
            boq = await _repository.GetAsync(boqId.Value) ?? throw new InvalidOperationException("Target BOQ was not found.");
            if (boq.ProjectId != projectId) throw new InvalidOperationException("Target BOQ does not belong to the selected project.");
            var source = sourceVersionId.HasValue
                ? boq.Versions.FirstOrDefault(v => v.Id == sourceVersionId.Value)
                : boq.Versions.OrderByDescending(v => v.VersionNo).FirstOrDefault();
            if (source == null) throw new InvalidOperationException(sourceVersionId.HasValue ? "The selected BOQ version was not found." : "Target BOQ has no version to revise.");
            var nextVersionNo = boq.Versions.Max(v => v.VersionNo) + 1;
            version = await _repository.AddVersionAsync(new BoqVersion
            {
                BoqId = boq.Id, VersionNo = nextVersionNo, VersionLabel = NextBaselineVersionLabel(boq.Versions), IsCurrentBaseline = false,
                Remarks = string.IsNullOrWhiteSpace(revisionNotes) ? null : revisionNotes.Trim(), CreatedBy = userId, CreatedAt = DateTime.UtcNow
            });
            lines.AddRange(source.Items.Select(item => new BoqItem
            {
                BoqVersionId = version.Id, ItemId = item.ItemId, ItemCode = item.ItemCode, ItemName = item.ItemName,
                CostCenterId = item.CostCenterId,
                LineNo = item.LineNo, DisplayLineNo = item.DisplayLineNo, Description = item.Description,
                Quantity = item.Quantity, UnitPrice = item.UnitPrice, Amount = item.Amount,
                SourceCurrency = item.SourceCurrency, SourceUnitPrice = item.SourceUnitPrice, ExchangeRate = item.ExchangeRate,
                AdditionalConsumption = item.AdditionalConsumption, AdditionalConsumptionUnitPrice = item.AdditionalConsumptionUnitPrice,
                AdditionalConsumptionAmount = item.AdditionalConsumptionAmount, AllTotal = item.AllTotal, Unit = item.Unit,
                Brand = item.Brand, ImageUrl = item.ImageUrl, Remarks = item.Remarks,
                AttachmentPath = item.AttachmentPath, AttachmentName = item.AttachmentName
            }));
        }
        else
        {
            var projectVersionNo = await NextProjectBoqVersionAsync(projectId);
            boq = await _repository.AddAsync(new Boq
            {
                ProjectId = projectId, ProjectVersionNo = projectVersionNo,
                Title = items.All(selection => selection.Item == null) ? "Project BOQ" : "BOQ from Item Master",
                Status = "Draft", CreatedBy = userId, CreatedAt = DateTime.UtcNow
            });
            version = await _repository.AddVersionAsync(new BoqVersion
            {
                BoqId = boq.Id, VersionNo = 1, VersionLabel = "1.0", IsCurrentBaseline = true,
                CreatedBy = userId, CreatedAt = DateTime.UtcNow
            });
        }
        var lineNo = lines.Count == 0 ? 1 : lines.Max(line => line.LineNo ?? 0) + 1;
        foreach (var selection in items)
        {
            var item = selection.Item;
            var request = selection.Request;
            var customName = request.ItemName?.Trim();
            var conversion = selection.Conversion;
            var sourcePrice = item?.UnitPrice ?? request.UnitPrice;
            var unitPrice = conversion.Convert(sourcePrice);
            var additionalPrice = conversion.Convert(request.AdditionalConsumptionUnitPrice);
            lines.Add(new BoqItem
            {
                BoqVersionId = version.Id,
                ItemId = item?.Id,
                CostCenterId = selection.Request.CostCenterId ?? otherCenter.Id,
                ItemCode = item?.ItemCode,
                ItemName = item?.Name ?? customName,
                LineNo = lineNo,
                DisplayLineNo = (lineNo++).ToString(),
                Description = item != null
                    ? item.Description ?? item.Name
                    : string.IsNullOrWhiteSpace(request.Description) ? customName : request.Description.Trim(),
                Quantity = request.Quantity,
                UnitPrice = unitPrice,
                SourceCurrency = conversion.SourceCurrency,
                SourceUnitPrice = conversion.IsConverted ? sourcePrice : null,
                ExchangeRate = conversion.Rate,
                Amount = request.Quantity * unitPrice,
                AdditionalConsumption = request.AdditionalConsumption,
                AdditionalConsumptionUnitPrice = additionalPrice,
                AdditionalConsumptionAmount = request.AdditionalConsumption * additionalPrice,
                AllTotal = (request.Quantity * unitPrice) + (request.AdditionalConsumption * additionalPrice),
                Unit = item?.Unit?.Name ?? request.Unit?.Trim(),
                Brand = item?.Brand?.Name ?? (string.IsNullOrWhiteSpace(request.Brand) ? null : request.Brand.Trim()),
                ImageUrl = item?.ImageUrl,
                Remarks = request.Remarks,
                AttachmentPath = request.AttachmentPath,
                AttachmentName = request.AttachmentName
            });
        }

        await _repository.AddItemsAsync(lines);
        await transaction.CommitAsync();
        if (boqId.HasValue) await _audit.LogAsync(userId, "ImportMasterRevision", "BOQ", boq.Id, $"Version {version.VersionNo}; {requestedLines.Count(l => l.ItemId.HasValue)} Item Master and {requestedLines.Count(l => !l.ItemId.HasValue)} custom lines added");
        return await _repository.GetAsync(boq.Id) ?? boq;
    }

    /// <summary>Project currency and the USD multiplier; a sub-project without its own multiplier uses the nearest parent's.</summary>
    public async Task<BoqCurrencyInfo?> GetCurrencyAsync(long projectId)
    {
        var project = await _db.Projects.AsNoTracking().Where(p => p.Id == projectId)
            .Select(p => new { p.Id, p.Currency, p.UsdExchangeRate, p.ParentProjectId }).FirstOrDefaultAsync();
        if (project == null) return null;
        var currencyCode = string.IsNullOrWhiteSpace(project.Currency) ? "USD" : project.Currency.Trim().ToUpperInvariant();
        decimal? rate = project.UsdExchangeRate;
        long? inheritedFrom = null;
        var parentId = project.ParentProjectId;
        var seen = new HashSet<long> { project.Id };
        while (!rate.HasValue && parentId.HasValue && seen.Add(parentId.Value))
        {
            var parent = await _db.Projects.AsNoTracking().Where(p => p.Id == parentId.Value)
                .Select(p => new { p.Id, p.Currency, p.UsdExchangeRate, p.ParentProjectId }).FirstOrDefaultAsync();
            if (parent == null) break;
            if (parent.UsdExchangeRate.HasValue && string.Equals(parent.Currency, currencyCode, StringComparison.OrdinalIgnoreCase))
            {
                rate = parent.UsdExchangeRate;
                inheritedFrom = parent.Id;
            }
            parentId = parent.ParentProjectId;
        }
        return new BoqCurrencyInfo
        {
            ProjectId = projectId, Currency = currencyCode,
            UsdExchangeRate = currencyCode == "USD" ? 1m : rate,
            OwnUsdExchangeRate = project.UsdExchangeRate,
            RateInheritedFromProjectId = inheritedFrom
        };
    }

    public async Task<BoqCurrencyInfo> SetUsdExchangeRateAsync(long projectId, decimal? rate, long userId)
    {
        await _permissions.EnsureModuleAsync(userId, projectId, "BOQ", "update");
        if (rate.HasValue && (rate.Value <= 0 || rate.Value > 1_000_000m))
            throw new InvalidOperationException("The USD multiplier must be greater than zero.");
        var project = await _db.Projects.FirstOrDefaultAsync(p => p.Id == projectId) ?? throw new InvalidOperationException("Project not found.");
        if (string.Equals(project.Currency, "USD", StringComparison.OrdinalIgnoreCase) && rate.HasValue)
            throw new InvalidOperationException("This project already uses USD, so no multiplier is needed.");
        var previous = project.UsdExchangeRate;
        project.UsdExchangeRate = rate.HasValue ? Math.Round(rate.Value, 6) : null;
        project.UpdatedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync();
        await _audit.LogAsync(userId, "UpdateUsdMultiplier", "Project", projectId,
            $"USD → {project.Currency} multiplier changed from {previous?.ToString("0.######") ?? "not set"} to {project.UsdExchangeRate?.ToString("0.######") ?? "not set"}");
        return (await GetCurrencyAsync(projectId))!;
    }

    private static string NormalizePriceCurrency(string? currency, string projectCurrency) =>
        string.IsNullOrWhiteSpace(currency) ? projectCurrency : currency.Trim().ToUpperInvariant();

    /// <summary>How prices entered in one currency become project-currency prices.</summary>
    private sealed class PriceConversion
    {
        public string? SourceCurrency { get; private init; }
        public decimal? Rate { get; private init; }
        public bool IsConverted => Rate.HasValue;

        public decimal Convert(decimal price) => Rate.HasValue ? Math.Round(price * Rate.Value, 2, MidpointRounding.AwayFromZero) : price;

        public static PriceConversion For(string sourceCurrency, BoqCurrencyInfo project)
        {
            if (string.Equals(sourceCurrency, project.Currency, StringComparison.OrdinalIgnoreCase)) return new PriceConversion();
            if (sourceCurrency == "USD")
            {
                if (!project.UsdExchangeRate.HasValue)
                    throw new InvalidOperationException($"Prices are in USD but the project uses {project.Currency}. Set the USD → {project.Currency} multiplier on the BOQ page first.");
                return new PriceConversion { SourceCurrency = "USD", Rate = project.UsdExchangeRate };
            }
            throw new InvalidOperationException($"Prices in {sourceCurrency} cannot be converted to {project.Currency}. Only USD prices can be converted with the multiplier.");
        }
    }

    public async Task<BoqVersion> CreateRevisionAsync(long boqId, string? remarks, long userId, long? sourceVersionId = null)
    {
        var boq = await _repository.GetAsync(boqId) ?? throw new KeyNotFoundException("BOQ was not found.");
        await _permissions.EnsureModuleAsync(userId, boq.ProjectId, "BOQ", "edit");
        var source = sourceVersionId.HasValue
            ? boq.Versions.FirstOrDefault(v => v.Id == sourceVersionId.Value)
            : boq.Versions.OrderByDescending(v => v.VersionNo).FirstOrDefault();
        if (source == null) throw new InvalidOperationException(sourceVersionId.HasValue ? "The selected BOQ version was not found." : "This BOQ has no version to revise.");
        var nextVersionNo = boq.Versions.Max(v => v.VersionNo) + 1;

        var revision = await _repository.AddVersionAsync(new BoqVersion
        {
            BoqId = boqId,
            VersionNo = nextVersionNo,
            VersionLabel = NextBaselineVersionLabel(boq.Versions),
            Remarks = string.IsNullOrWhiteSpace(remarks) ? null : remarks.Trim(),
            CreatedBy = userId,
            CreatedAt = DateTime.UtcNow,
            IsCurrentBaseline = false
        });
        var copiedItems = source.Items.Select(item => new BoqItem
        {
            BoqVersionId = revision.Id,
            ItemId = item.ItemId,
            CostCenterId = item.CostCenterId,
            ItemCode = item.ItemCode,
            ItemName = item.ItemName,
            LineNo = item.LineNo,
            DisplayLineNo = item.DisplayLineNo ?? item.LineNo?.ToString(),
            Description = item.Description,
            Quantity = item.Quantity,
            UnitPrice = item.UnitPrice,
            SourceCurrency = item.SourceCurrency,
            SourceUnitPrice = item.SourceUnitPrice,
            ExchangeRate = item.ExchangeRate,
            Amount = item.Amount,
            AdditionalConsumption = item.AdditionalConsumption,
            AdditionalConsumptionUnitPrice = item.AdditionalConsumptionUnitPrice,
            AdditionalConsumptionAmount = item.AdditionalConsumptionAmount,
            AllTotal = item.AllTotal,
            Unit = item.Unit,
            Brand = item.Brand,
            ImageUrl = item.ImageUrl,
            Remarks = item.Remarks,
            AttachmentPath = item.AttachmentPath,
            AttachmentName = item.AttachmentName
        }).ToList();
        await _repository.AddItemsAsync(copiedItems);
        await _audit.LogAsync(userId, "CreateRevision", "BOQ", boqId, $"Version {revision.VersionNo} from version {source.VersionNo}");
        revision.Items = copiedItems;
        return revision;
    }

    public async Task<BoqVersion?> UpdateRevisionRemarksAsync(long boqId, long versionId, string? remarks, long userId)
    {
        var boq = await _repository.GetAsync(boqId);
        if (boq == null) return null;
        await _permissions.EnsureModuleAsync(userId, boq.ProjectId, "BOQ", "update");
        var version = boq.Versions.FirstOrDefault(v => v.Id == versionId);
        if (version == null) return null;
        version.Remarks = string.IsNullOrWhiteSpace(remarks) ? null : remarks.Trim();
        _db.BoqVersions.Update(version);
        await _db.SaveChangesAsync();
        await _audit.LogAsync(userId, "UpdateVersionRemarks", "BOQ", boqId, $"Version {version.VersionNo} remarks updated");
        return version;
    }

    public async Task<bool> DeleteVersionAsync(long boqId, long versionId, long userId)
    {
        var boq = await _repository.GetAsync(boqId);
        if (boq == null) return false;
        await _permissions.EnsureModuleAsync(userId, boq.ProjectId, "BOQ", "delete");
        var version = boq.Versions.FirstOrDefault(v => v.Id == versionId);
        if (version == null) return false;
        if (boq.Versions.Count <= 1) throw new InvalidOperationException("The last BOQ version cannot be deleted.");
        if (version.IsCurrentBaseline) throw new InvalidOperationException("Set another version as the current baseline before deleting this version.");
        _db.BoqVersions.Remove(version);
        await _db.SaveChangesAsync();
        await _audit.LogAsync(userId, "DeleteVersion", "BOQ", boqId, $"Version {version.VersionNo} deleted");
        return true;
    }

    private static string NextBaselineVersionLabel(IEnumerable<BoqVersion> versions)
    {
        var allVersions = versions.ToList();
        return $"1.{allVersions.Count}";
    }

    public async Task<BoqVersion?> SetCurrentBaselineAsync(long boqId, long versionId, long userId)
    {
        var boq = await _repository.GetAsync(boqId);
        if (boq == null) return null;
        await _permissions.EnsureModuleAsync(userId, boq.ProjectId, "BOQ", "update");
        var selected = boq.Versions.SingleOrDefault(v => v.Id == versionId);
        if (selected == null) return null;
        var firstVersion = boq.Versions.OrderBy(v => v.VersionNo).FirstOrDefault();
        if (firstVersion != null && selected.Id != firstVersion.Id)
            throw new InvalidOperationException("The first BOQ version is the permanent baseline and cannot be changed.");
        await _repository.SetCurrentBaselineAsync(boqId, versionId);
        foreach (var version in boq.Versions) version.IsCurrentBaseline = version.Id == versionId;
        await _audit.LogAsync(userId, "SetBaseline", "BOQ", boqId, $"Current baseline set to version {selected.VersionNo}");
        return selected;
    }

    public async Task<BoqItem?> UpdateRevisionItemAsync(long boqId, long versionId, long itemId, UpdateBoqVersionItemRequest request, long userId)
    {
        var boq = await _repository.GetAsync(boqId);
        if (boq == null) return null;
        await _permissions.EnsureModuleAsync(userId, boq.ProjectId, "BOQ", "update");
        var latest = boq.Versions.OrderByDescending(v => v.VersionNo).FirstOrDefault();
        var superAdmin = await _permissions.IsAdminAsync(userId);
        var requestedVersion = boq.Versions.FirstOrDefault(v => v.Id == versionId);
        var adminBaselineEdit = requestedVersion?.IsCurrentBaseline == true && superAdmin;
        if (requestedVersion == null || (!adminBaselineEdit && (latest == null || latest.Id != versionId || latest.IsCurrentBaseline)))
            throw new InvalidOperationException("Only the latest draft revision or Super-Admin baseline Cost Centre edits are allowed.");
        if (request.Quantity <= 0) throw new InvalidOperationException("Quantity must be greater than zero.");
        if (request.AdditionalConsumption < 0) throw new InvalidOperationException("Additional consumption cannot be negative.");
        if (request.AdditionalConsumptionUnitPrice < 0) throw new InvalidOperationException("Price for additional consumption cannot be negative.");
        var item = await _repository.GetItemAsync(itemId);
        if (item == null || item.BoqVersionId != versionId) return null;
        var costCenterId = request.CostCenterId ?? item.CostCenterId;
        if (!costCenterId.HasValue)
            costCenterId = (await GetOrCreateOtherCostCenterAsync(boq.ProjectId)).Id;
        if (!await _db.CostCenters.AnyAsync(c => c.Id == costCenterId && c.ProjectId == boq.ProjectId))
            throw new InvalidOperationException("Cost Centre does not belong to this project.");
        if (!superAdmin && request.CostCenterId.HasValue && request.CostCenterId.Value != item.CostCenterId)
            throw new InvalidOperationException("Cost Centre is locked after the item is saved. Only Super Admin can change it.");
        if (adminBaselineEdit)
        {
            item.CostCenterId = costCenterId;
            await _repository.UpdateItemAsync(item);
            await _audit.LogAsync(userId, "UpdateCostCentre", "BOQ", boqId, $"Baseline line {itemId}");
            return item;
        }
        if (request.UnitPrice != item.UnitPrice)
            throw new InvalidOperationException("Purchase price cannot be changed in a BOQ revision.");
        if (request.Quantity != item.Quantity)
            throw new InvalidOperationException("Quantity cannot be changed in a BOQ revision.");
        if (!string.Equals((request.Description ?? string.Empty).Trim(), (item.Description ?? string.Empty).Trim(), StringComparison.Ordinal))
            throw new InvalidOperationException("Description cannot be changed in a BOQ revision.");
        var unitPrice = item.UnitPrice;
        var description = item.Description;
        var previousVersion = boq.Versions.Where(v => v.VersionNo < latest.VersionNo).OrderByDescending(v => v.VersionNo).FirstOrDefault();
        var previousItem = previousVersion?.Items.FirstOrDefault(i => i.LineNo == item.LineNo);
        var remarks = request.Remarks?.Trim();
        var lineChanged = previousItem != null &&
            (previousItem.Quantity != item.Quantity || previousItem.UnitPrice != unitPrice ||
             previousItem.AdditionalConsumption != request.AdditionalConsumption ||
             previousItem.AdditionalConsumptionUnitPrice != request.AdditionalConsumptionUnitPrice ||
             !string.Equals(previousItem.Description, description, StringComparison.Ordinal) ||
             !string.Equals(previousItem.Remarks, remarks, StringComparison.Ordinal));
        decimal amount, additionalAmount, allTotal;
        try
        {
            amount = request.Quantity * unitPrice;
            additionalAmount = request.AdditionalConsumption * request.AdditionalConsumptionUnitPrice;
            allTotal = amount + additionalAmount;
        }
        catch (OverflowException) { throw new InvalidOperationException("Quantity × purchase price exceeds the supported amount range."); }
        if (previousItem != null)
        {
            var previousSerial = previousItem.DisplayLineNo ?? previousItem.LineNo?.ToString() ?? item.LineNo?.ToString() ?? "1";
            if (lineChanged)
            {
                var serialParts = previousSerial.Split('.');
                var revisionCount = serialParts.Length > 1 && int.TryParse(serialParts[^1], out var previousRevision) ? previousRevision : 0;
                item.DisplayLineNo = $"{serialParts[0]}.{revisionCount + 1}";
            }
            else item.DisplayLineNo = previousSerial;
        }
        item.Amount = amount;
        item.AdditionalConsumption = request.AdditionalConsumption;
        item.AdditionalConsumptionUnitPrice = request.AdditionalConsumptionUnitPrice;
        item.AdditionalConsumptionAmount = additionalAmount;
        item.AllTotal = allTotal;
        item.Remarks = remarks;
        item.CostCenterId = costCenterId;
        await _repository.UpdateItemAsync(item);
        await _audit.LogAsync(userId, "UpdateRevisionLine", "BOQ", boqId, $"Version {latest.VersionNo}, line {itemId}");
        return item;
    }

    private async Task<CostCenter> GetOrCreateOtherCostCenterAsync(long projectId)
    {
        var other = await _db.CostCenters.FirstOrDefaultAsync(c => c.ProjectId == projectId && c.Name.ToLower() == "other");
        if (other != null) return other;
        var codes = await _db.CostCenters.Where(c => c.ProjectId == projectId).Select(c => c.Code).ToListAsync();
        other = new CostCenter
        {
            ProjectId = projectId,
            Code = EntityCodes.Next(codes, EntityCodes.CostCenter),
            Name = "Other",
            BudgetAmount = 0,
            CreatedAt = DateTime.UtcNow
        };
        _db.CostCenters.Add(other);
        await _db.SaveChangesAsync();
        return other;
    }

    public async Task<List<BoqItem>> UpdateRevisionItemsAsync(long boqId, long versionId, List<UpdateBoqRevisionLineRequest> lines, long userId)
    {
        await using var transaction = await _db.Database.BeginTransactionAsync();
        var updated = new List<BoqItem>(lines.Count);
        foreach (var line in lines)
        {
            var item = await UpdateRevisionItemAsync(boqId, versionId, line.ItemId, line.Values, userId);
            if (item == null) throw new InvalidOperationException($"BOQ line {line.ItemId} was not found in this revision.");
            updated.Add(item);
        }
        await transaction.CommitAsync();
        return updated;
    }

    public async Task<bool> RemoveRevisionItemAsync(long boqId, long versionId, long itemId, long userId)
    {
        var boq = await _repository.GetAsync(boqId);
        if (boq == null) return false;
        await _permissions.EnsureModuleAsync(userId, boq.ProjectId, "BOQ", "update");
        var latest = boq.Versions.OrderByDescending(v => v.VersionNo).FirstOrDefault();
        if (latest == null || latest.Id != versionId || latest.IsCurrentBaseline)
            throw new InvalidOperationException("Only lines in the latest draft revision can be removed.");
        var item = await _repository.GetItemAsync(itemId);
        if (item == null || item.BoqVersionId != versionId) return false;
        await _repository.DeleteItemAsync(item);
        await _audit.LogAsync(userId, "RemoveRevisionLine", "BOQ", boqId, $"Version {latest.VersionNo}, line {itemId}");
        return true;
    }

    private static string? CombineBoqRemarks(BOQImportLineDto line)
    {
        var parts = new List<string>();
        if (!string.IsNullOrWhiteSpace(line.Remarks)) parts.Add(line.Remarks);
        if (!string.IsNullOrWhiteSpace(line.Brand)) parts.Add($"Brand: {line.Brand}");
        if (!string.IsNullOrWhiteSpace(line.Unit)) parts.Add($"Unit: {line.Unit}");
        if (!string.IsNullOrWhiteSpace(line.AttachmentPath)) parts.Add(line.AttachmentPath);
        return parts.Count == 0 ? null : string.Join(" | ", parts);
    }
}

using System.ComponentModel.DataAnnotations.Schema;

namespace project_tracker_madhu.Models.Entities;

[Table("boqs")]
public class Boq
{
    public long Id { get; set; }
    public long ProjectId { get; set; }
    public int ProjectVersionNo { get; set; }
    public string Title { get; set; } = string.Empty;
    public string Status { get; set; } = "Draft";
    public long? CreatedBy { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime? UpdatedAt { get; set; }
    public Project Project { get; set; } = null!;
    public ICollection<BoqVersion> Versions { get; set; } = new List<BoqVersion>();
}

[Table("boq_versions")]
public class BoqVersion
{
    public long Id { get; set; }
    public long BoqId { get; set; }
    public int VersionNo { get; set; }
    public string? VersionLabel { get; set; }
    public bool IsCurrentBaseline { get; set; }
    public string? Remarks { get; set; }
    public long? CreatedBy { get; set; }
    public DateTime CreatedAt { get; set; }
    public Boq Boq { get; set; } = null!;
    public ICollection<BoqItem> Items { get; set; } = new List<BoqItem>();
}

[Table("boq_items")]
public class BoqItem
{
    public long Id { get; set; }
    public long BoqVersionId { get; set; }
    public long? ItemId { get; set; }
    public long? CostCenterId { get; set; }
    public string? ItemCode { get; set; }
    public string? ItemName { get; set; }
    public int? LineNo { get; set; }
    public string? DisplayLineNo { get; set; }
    public string? Description { get; set; }
    public decimal Quantity { get; set; }
    public decimal UnitPrice { get; set; }
    /// <summary>When the price was entered in another currency (e.g. USD): that currency, the original price and the multiplier used.</summary>
    public string? SourceCurrency { get; set; }
    public decimal? SourceUnitPrice { get; set; }
    public decimal? ExchangeRate { get; set; }
    public decimal Amount { get; set; }
    public decimal AdditionalConsumption { get; set; }
    public decimal AdditionalConsumptionUnitPrice { get; set; }
    public decimal AdditionalConsumptionAmount { get; set; }
    public decimal AllTotal { get; set; }
    public string? Unit { get; set; }
    public string? Brand { get; set; }
    public string? ImageUrl { get; set; }
    public string? Remarks { get; set; }
    public string? AttachmentPath { get; set; }
    public string? AttachmentName { get; set; }
    public BoqVersion BoqVersion { get; set; } = null!;
    public Item? Item { get; set; }
}

using System.Text;
using System.Text.Json.Serialization;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.StaticFiles;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.FileProviders;
using Microsoft.IdentityModel.Tokens;
using Microsoft.OpenApi;
using project_tracker_madhu;
using project_tracker_madhu.DatabaseLayer;
using project_tracker_madhu.DatabaseLayer.Context;
using project_tracker_madhu.Common;
using project_tracker_madhu.Middleware;

var builder = WebApplication.CreateBuilder(args);
var useLiveDatabaseInDevelopment = builder.Environment.IsDevelopment()
    && builder.Configuration.GetValue<bool>("Database:UseLiveDatabaseInDevelopment");
var connectionName = useLiveDatabaseInDevelopment
    ? "AppDbContextConnection_Remote"
    : "AppDbContextConnection";
var connectionString = builder.Configuration.GetConnectionString(connectionName)
    ?? throw new InvalidOperationException($"Connection string '{connectionName}' not found.");

builder.Services.AddDbContext<AppDbContext>(options => options.UseNpgsql(connectionString));
builder.Services.AddWisetrackModules();

builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer(options =>
    {
        options.TokenValidationParameters = new TokenValidationParameters
        {
            ValidateIssuer = true,
            ValidateAudience = true,
            ValidateLifetime = true,
            ValidateIssuerSigningKey = true,
            ValidIssuer = builder.Configuration["Jwt:Issuer"],
            ValidAudience = builder.Configuration["Jwt:Audience"],
            IssuerSigningKey = new SymmetricSecurityKey(
                Encoding.UTF8.GetBytes(builder.Configuration["Jwt:Key"] ?? throw new InvalidOperationException("Jwt:Key missing")))
        };
    });
builder.Services.AddAuthorization();

builder.Services.AddControllers()
    .AddJsonOptions(options =>
    {
        options.JsonSerializerOptions.ReferenceHandler = ReferenceHandler.IgnoreCycles;
    });
builder.Services.AddControllersWithViews();
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen(options =>
{
    options.SwaggerDoc("v1", new OpenApiInfo
    {
        Title = "Wisetrack API",
        Version = "v1",
        Description = "Engineering project tracking APIs. Authorize with JWT from POST /api/auth/login."
    });
    options.CustomSchemaIds(type => (type.FullName ?? type.Name).Replace("+", ".", StringComparison.Ordinal));
    options.DocInclusionPredicate((_, api) =>
        !string.IsNullOrEmpty(api.HttpMethod) &&
        api.RelativePath != null &&
        api.RelativePath.StartsWith("api/", StringComparison.OrdinalIgnoreCase));
    options.AddSecurityDefinition("Bearer", new OpenApiSecurityScheme
    {
        Name = "Authorization",
        Type = SecuritySchemeType.Http,
        Scheme = "bearer",
        BearerFormat = "JWT",
        In = ParameterLocation.Header,
        Description = "Paste JWT token only (Swagger adds Bearer prefix)."
    });
    options.AddSecurityRequirement(document => new OpenApiSecurityRequirement
    {
        [new OpenApiSecuritySchemeReference("Bearer", document)] = new List<string>()
    });
});
builder.Services.AddCors(options =>
{
    options.AddPolicy("frontend", policy => policy.AllowAnyOrigin().AllowAnyHeader().AllowAnyMethod().WithExposedHeaders("Content-Disposition"));
});

var app = builder.Build();

// Keep the project-to-project allocation ledger available even when development
// startup intentionally skips the broader schema bootstrap and seed process.
using (var scope = app.Services.CreateScope())
{
    var logger = scope.ServiceProvider.GetRequiredService<ILoggerFactory>().CreateLogger("Startup");
    try
    {
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        await DatabaseBootstrap.EnsureProjectPermissionResortScopeSchemaAsync(db);
        await DatabaseBootstrap.EnsureProjectBudgetAllocationSchemaAsync(db);
        await DatabaseBootstrap.EnsureBudgetRecordAttachmentsSchemaAsync(db);
        await DatabaseBootstrap.EnsureIssueLogTypeSchemaAsync(db);
        await DatabaseBootstrap.EnsureDrawingUploadSchemaAsync(db);
        await DatabaseBootstrap.EnsureActualCostBoqItemsSchemaAsync(db);
        await DatabaseBootstrap.EnsureCostCentreBoqSchemaAsync(db);
        await DatabaseBootstrap.EnsureTaskCompletionEvidenceSchemaAsync(db);
        await DatabaseBootstrap.EnsureTaskMaterialsSchemaAsync(db);
        await DatabaseBootstrap.EnsureBoqCurrencySchemaAsync(db);
        await DatabaseBootstrap.EnsureUserResortAccessSchemaAsync(db);
        await DatabaseBootstrap.EnsurePasswordResetSchemaAsync(db);
    }
    catch (Exception ex)
    {
        logger.LogWarning(ex, "Project budget allocation schema setup was deferred.");
    }
}

if (builder.Configuration.GetValue<bool?>("Database:BootstrapOnStartup") ?? true)
{
    using (var scope = app.Services.CreateScope())
    {
        var logger = scope.ServiceProvider.GetRequiredService<ILoggerFactory>().CreateLogger("Startup");
        try
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            await DatabaseBootstrap.EnsureSchemaAndSeedAsync(
                db, app.Environment, logger,
                builder.Configuration.GetValue<bool>("Database:SeedDemoData"));
        }
        catch (Exception ex)
        {
            logger.LogError(ex,
                "Database bootstrap failed. Ensure PostgreSQL is reachable and run Database/wisetrack_schema.sql if needed.");
        }
    }
}

// Keep the login accounts/passwords in sync even when the development environment
// skips the full schema/data bootstrap.
using (var scope = app.Services.CreateScope())
{
    var logger = scope.ServiceProvider.GetRequiredService<ILoggerFactory>().CreateLogger("LoginAccounts");
    try
    {
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        await DbSeeder.EnsureLoginAccountsAsync(db);
        logger.LogInformation("Login demo accounts synchronized.");
    }
    catch (Exception ex)
    {
        logger.LogWarning(ex, "Login demo accounts could not be synchronized. Check database connectivity and schema.");
    }
}

if (!app.Environment.IsDevelopment())
{
    app.UseExceptionHandler("/Home/Error");
    app.UseHsts();
}

app.UseMiddleware<ExceptionHandlingMiddleware>();
if (!app.Environment.IsDevelopment())
    app.UseHttpsRedirection();
app.UseRouting();
app.UseCors("frontend");
app.UseSwagger();
app.UseSwaggerUI(options =>
{
    options.SwaggerEndpoint("/swagger/v1/swagger.json", "Wisetrack API v1");
    options.RoutePrefix = "swagger";
});
app.UseAuthentication();
app.UseAuthorization();

var frontendPath = Path.Combine(app.Environment.ContentRootPath, "frontend");
if (!Directory.Exists(frontendPath))
{
    var altPath = Path.Combine(AppContext.BaseDirectory, "frontend");
    if (Directory.Exists(altPath)) frontendPath = altPath;
}
if (Directory.Exists(frontendPath))
{
    var frontendFiles = new PhysicalFileProvider(frontendPath);
    app.UseDefaultFiles(new DefaultFilesOptions
    {
        FileProvider = frontendFiles,
        RequestPath = "/app",
        DefaultFileNames = { "login.html", "dashboard.html", "index.html" }
    });
    app.UseStaticFiles(new StaticFileOptions
    {
        FileProvider = frontendFiles,
        RequestPath = "/app",
        OnPrepareResponse = ctx =>
        {
            ctx.Context.Response.Headers.CacheControl = "no-cache, no-store, must-revalidate";
            ctx.Context.Response.Headers.Pragma = "no-cache";
        }
    });
}

var uploadsPath = Path.Combine(app.Environment.ContentRootPath, "uploads");
Directory.CreateDirectory(uploadsPath);
app.UseStaticFiles(new StaticFileOptions
{
    FileProvider = new PhysicalFileProvider(uploadsPath),
    RequestPath = "/uploads"
});
app.MapGet("/uploads/{**key}", async (string key, IUploadStorage storage, CancellationToken cancellationToken) =>
{
    var stream = await storage.OpenReadAsync(key, cancellationToken);
    if (stream == null) return (IResult)Results.NotFound();
    var contentType = new FileExtensionContentTypeProvider().TryGetContentType(key, out var detected)
        ? detected
        : "application/octet-stream";
    return (IResult)Results.File(stream, contentType, enableRangeProcessing: true);
});

app.MapStaticAssets();
app.MapControllers();
app.MapGet("/", () => Results.Redirect("/app/login.html")).ExcludeFromDescription();
app.MapControllerRoute(name: "default", pattern: "{controller=Home}/{action=Index}/{id?}").WithStaticAssets();
app.Run();
